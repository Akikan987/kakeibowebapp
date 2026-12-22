import { useCallback, useMemo } from 'react'
import { indexSplits } from '../domain/ledger'
import type { ExpenseDraft } from '../entries/draft'
import { MAX_ENTRY_YEN, parseYenAmount } from '../entries/amount'
import { deleteExpenseWrite, DuplicateFinancialMessageError, ExpenseChangedError, undoExpenseWrite, writeExpense, type ExpenseUndo } from '../entries/persistence'
import { writeReviewedPayment } from '../entries/reviewedPayment'
import { saveSettlement } from '../finance/persistence'
import { refundTotal } from '../finance/ledger'
import { pageMatches, readAccount } from '../ledgerSession'
import { DEFAULT_CASH_METHOD_ID, db } from '../db'
import { DEFAULT_TITLE, TYPE_EXPENSE, newId, now, type Category, type Expense, type Member, type Settlement } from '../types'
import type { StoreContext } from './context'

/** Entries, split members, settlements and categories. */
export function useLedgerActions({
  cashAccounts, expenseRefunds, expenses, members, categories, splits, paymentMethods, prepaidCharges, settlementOwner, account, setCategories, setSyncError, setMessage, sessionEpoch, notify, reload, autoSync,
}: StoreContext) {
  // ---------------- 明細 ----------------

  const offerExpenseUndo = useCallback((ticket: ExpenseUndo, operation: '保存' | '削除') => {
    const owner = account?.uid ?? 'offline'
    const epoch = sessionEpoch.current
    let undoing = false
    setMessage({
      text: `${operation}しました`,
      kind: 'ok',
      action: { label: '取り消す', onClick: () => {
        if (undoing || sessionEpoch.current !== epoch || (readAccount()?.uid ?? 'offline') !== owner) return
        undoing = true
        void (async () => {
          try {
            if (!await undoExpenseWrite(ticket)) {
              notify(`${operation}後に明細が変更・再登録されたため取り消せません。履歴を確認してください`, 'error')
              return
            }
            await reload()
            notify(`直前の${operation}を取り消しました`)
            autoSync()
          } catch { notify('取り消せませんでした。履歴を確認してください', 'error') }
        })()
      } },
    })
  }, [account?.uid, autoSync, notify, reload])

  const saveExpense = useCallback(
    async (draft: ExpenseDraft, options?: { gmailBatchOwner: string }) => {
      const { amount } = parseYenAmount(draft.amountYen, MAX_ENTRY_YEN)
      if (amount === undefined) {
        notify('金額を入力してください', 'error')
        return false
      }
      if (!['income', 'expense'].includes(draft.type) || !Number.isFinite(new Date(draft.purchasedAtMillis).getTime())) {
        notify('種類と記録日時を確認してください', 'error')
        return false
      }
      const valid = draft.splits
        .map((s) => ({ memberId: s.memberId, amount: parseInt(s.amount, 10) }))
        .filter((s) => Number.isFinite(s.amount) && s.amount > 0)
      if (draft.type === TYPE_EXPENSE && valid.some((split) => !members.some((member) => member.id === split.memberId))) {
        notify('割り勘メンバーが削除されています。選び直すか、該当の割り勘を外してください', 'error')
        return false
      }
      const splitSum = valid.reduce((a, b) => a + b.amount, 0)
      if (splitSum > amount) {
        notify(`割り勘の合計（¥${splitSum}）が金額を超えています`, 'error')
        return false
      }
      const paymentMethodId =
        draft.type === TYPE_EXPENSE
          ? draft.paymentMethodId || DEFAULT_CASH_METHOD_ID
          : ''
      const paymentMethod = paymentMethods.find(
        (method) => method.id === paymentMethodId,
      )
      if (draft.type === TYPE_EXPENSE && !paymentMethod) {
        notify('決済方法を選んでください', 'error')
        return false
      }
      const prior = draft.editingId ? expenses.find((row) => row.id === draft.editingId) : undefined
      // Keep the historical snapshot when editing; changing the default account is not retroactive.
      const cashAccountId = draft.type === TYPE_EXPENSE && ['credit', 'prepaid'].includes(paymentMethod!.type) ? '' :
        draft.cashAccountId ?? (prior && prior.paymentMethodId === paymentMethodId ? prior.cashAccountId ?? '' : paymentMethod?.cashAccountId ?? '')
      if (cashAccountId && !cashAccounts.some((row) => row.id === cashAccountId)) { notify('口座を選び直してください', 'error'); return false }
      const refunded = draft.editingId ? refundTotal(expenseRefunds, draft.editingId) : 0
      if (refunded && (draft.type !== TYPE_EXPENSE || amount - splitSum < refunded)) { notify('返金済みの本人負担額を下回る変更はできません', 'error'); return false }
      if (paymentMethod?.type === 'prepaid') {
        const charged = prepaidCharges
          .filter((charge) => charge.prepaidMethodId === paymentMethod.id)
          .reduce((sum, charge) => sum + charge.amountYen, 0)
        const spentExceptEditing = expenses
          .filter(
            (expense) =>
              expense.id !== draft.editingId &&
              expense.type === TYPE_EXPENSE &&
              expense.paymentMethodId === paymentMethod.id,
          )
          .reduce((sum, expense) => sum + expense.amountYen, 0)
        const transferredOut = prepaidCharges.filter((charge) => charge.fundingMethodId === paymentMethod.id).reduce((sum, charge) => sum + charge.amountYen, 0)
        const available = charged - transferredOut - spentExceptEditing + expenseRefunds.filter((row) => row.paymentMethodId === paymentMethod.id).reduce((sum, row) => sum + row.amountYen, 0)
        if (amount > available) {
          notify(
            `「${paymentMethod.name}」の残高（¥${available.toLocaleString()}）が不足しています`,
            'error',
          )
          return false
        }
      }
      const ts = now()
      const id = draft.editingId ?? newId()
      try {
        const expense: Expense = {
          id,
          title: draft.title.trim() || DEFAULT_TITLE,
          amountYen: amount,
          purchasedAtMillis: draft.purchasedAtMillis,
          category: draft.category.trim() || DEFAULT_TITLE,
          source: draft.source,
          type: draft.type,
          paymentMethodId,
          cashAccountId,
          updatedAt: ts,
          deleted: false,
        }
        if (options) {
          if (!paymentMethod || draft.editingId || draft.splits.length) return false
          const owner = options.gmailBatchOwner
          await writeReviewedPayment(expense, paymentMethod, () =>
            !!owner && account?.uid === owner && pageMatches(owner) && readAccount()?.uid === owner)
          // A successful commit must return its ID even if refreshing the UI fails.
          // Gmail can then retry the acknowledgement without saving a second expense.
          try {
            autoSync()
            await reload()
          } catch {
            setSyncError(true)
            notify('保存済みです。画面を開き直して同期状況をご確認ください', 'error')
          }
          return id
        }
        const ticket = await writeExpense(expense, draft.type === TYPE_EXPENSE ? valid.map((v) => ({
          id: newId(),
          expenseId: id,
          memberId: v.memberId,
          amountYen: v.amount,
          updatedAt: ts,
          deleted: false,
        })) : [])
        await reload()
        offerExpenseUndo(ticket, '保存')
        autoSync()
        return id
      } catch (error) {
        notify(error instanceof DuplicateFinancialMessageError ? error.message : '保存できませんでした。入力内容を確認して再試行してください', 'error')
        return false
      }
    },
    [account?.uid, autoSync, cashAccounts, expenseRefunds, expenses, members, notify, offerExpenseUndo, paymentMethods, prepaidCharges, reload],
  )

  const deleteExpense = useCallback(
    async (e: Expense) => {
      if (expenseRefunds.some((row) => row.expenseId === e.id)) { notify('返金記録がある明細は削除できません。先に返金記録を確認してください', 'error'); return }
      try {
        const ticket = await deleteExpenseWrite(e)
        await reload()
        offerExpenseUndo(ticket, '削除')
        autoSync()
      } catch (error) {
        notify(error instanceof ExpenseChangedError ? error.message : '削除できませんでした。履歴を確認して再試行してください', 'error')
      }
    },
    [autoSync, expenseRefunds, notify, offerExpenseUndo, reload],
  )

  const splitIndex = useMemo(() => indexSplits(expenses, splits), [expenses, splits])
  const splitsOfExpense = useCallback(
    (expenseId: string) => splitIndex.byExpense.get(expenseId) ?? [],
    [splitIndex],
  )

  // ---------------- メンバー ----------------

  const addMember = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return false
      if (members.some((member) => member.name === trimmed)) {
        notify(`「${trimmed}」は既に追加されています`, 'error')
        return false
      }
      const linkedUid = ''
      const finalName = trimmed
      await db.members.put({
        id: newId(),
        name: finalName,
        linkedUid,
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(
        linkedUid
          ? `「${finalName}」さんのアカウントと連携しました`
          : 'メンバーを追加しました',
      )
      autoSync()
      return true
    },
    [account, autoSync, members, notify, reload],
  )

  const renameMember = useCallback(
    async (member: Member, name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return false
      const linkedUid = member.linkedUid
      const finalName = trimmed
      if (
        members.some(
          (existing) => existing.id !== member.id && existing.name === finalName,
        )
      ) {
        notify(`「${finalName}」は既に追加されています`, 'error')
        return false
      }
      await db.members.put({
        ...member,
        name: finalName,
        linkedUid,
        updatedAt: now(),
      })
      await reload()
      notify('メンバーの表示名を変更しました（共有先は変わりません）')
      autoSync()
      return true
    },
    [account, autoSync, members, notify, reload],
  )

  const deleteMember = useCallback(
    async (m: Member) => {
      await db.members.put({ ...m, deleted: true, updatedAt: now() })
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  const memberNames = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members])
  const memberName = useCallback(
    (id: string) => memberNames.get(id) ?? '(削除済み)',
    [memberNames],
  )

  const paymentNames = useMemo(
    () => new Map(paymentMethods.map((method) => [method.id, method.name])), [paymentMethods],
  )
  const paymentMethodName = useCallback(
    (id: string) => paymentNames.get(id) ?? '未設定',
    [paymentNames],
  )

  // ---------------- 清算 ----------------

  const settlementAccountsSupported = !account?.uid || settlementOwner === account.uid
  const recordSettlement = useCallback(
    async (memberId: string, amount: number, details?: { cashAccountId?: string; dateMillis: number }) => {
      if (details?.cashAccountId && !settlementAccountsSupported) {
        notify('受取口座を保存できるように、先に同期を完了してください', 'error')
        return false
      }
      try {
        await saveSettlement({
          id: newId(), memberId, amountYen: amount, dateMillis: details?.dateMillis ?? now(),
          ...(details?.cashAccountId ? { cashAccountId: details.cashAccountId } : {}),
          updatedAt: now(), deleted: false,
        })
        await reload()
        notify('清算を記録しました')
        autoSync()
        return true
      } catch (error) {
        notify(error instanceof Error ? error.message : '清算を記録できませんでした', 'error')
        return false
      }
    },
    [autoSync, notify, reload, settlementAccountsSupported],
  )

  const deleteSettlement = useCallback(
    async (s: Settlement) => {
      try {
        await saveSettlement({ ...s, deleted: true })
        await reload()
        notify('清算を取り消しました')
        autoSync()
      } catch (error) { notify(error instanceof Error ? error.message : '清算を取り消せませんでした', 'error') }
    },
    [autoSync, notify, reload],
  )

  // ---------------- 品目 ----------------

  const addCategory = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      if (categories.some((c) => c.name === trimmed)) {
        notify(`「${trimmed}」は既にあります`, 'error')
        return
      }
      const maxPos = categories.reduce((a, c) => Math.max(a, c.position), -1)
      await db.categories.put({
        id: newId(),
        name: trimmed,
        position: maxPos + 1,
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      autoSync()
    },
    [autoSync, categories, notify, reload],
  )

  const renameCategory = useCallback(
    async (c: Category, name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      await db.categories.put({ ...c, name: trimmed, updatedAt: now() })
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  const deleteCategory = useCallback(
    async (c: Category) => {
      await db.categories.put({ ...c, deleted: true, updatedAt: now() })
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  const reorderCategories = useCallback(
    async (ordered: Category[]) => {
      setCategories(ordered)
      const ts = now()
      await db.categories.bulkPut(
        ordered.map((c, i) => ({ ...c, position: i, updatedAt: ts })),
      )
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  return {
    saveExpense,
    deleteExpense,
    splitIndex,
    splitsOfExpense,
    addMember,
    renameMember,
    deleteMember,
    memberName,
    paymentMethodName,
    settlementAccountsSupported,
    recordSettlement,
    deleteSettlement,
    addCategory,
    renameCategory,
    deleteCategory,
    reorderCategories,
  }
}
