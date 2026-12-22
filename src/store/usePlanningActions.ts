import { useCallback } from 'react'
import { automaticStart, isPlanningAmount, recurringSource, type BulkPlanningResult } from '../domain/planning'
import { copyMissingBudgets, newBudgetId, postRecurring } from '../domain/planningPersistence'
import { db } from '../db'
import { DEFAULT_TITLE, TYPE_EXPENSE, TYPE_INCOME, newId, now, type Budget, type CardStatement, type Expense, type RecurringTemplate } from '../types'
import type { StoreContext } from './context'
import type { RecurringTemplateDraft, CardStatementDraft } from './contract'

/** Recurring items, budgets and card statements. */
export function usePlanningActions({
  cashAccounts, expenses, paymentMethods, budgets, account, notify, reload, autoSync, recordDueItems,
}: StoreContext) {
  // ---------------- 定期項目 ----------------

  const saveRecurringTemplate = useCallback(
    async (draft: RecurringTemplateDraft) => {
      const amountYen = Number(draft.amountYen)
      const title = draft.title.trim()
      if (!title || !isPlanningAmount(amountYen)) {
        notify('定期項目の名前と金額を入力してください', 'error')
        return false
      }
      if (!draft.category.trim()) {
        notify('品目を選んでください', 'error')
        return false
      }
      if (!Number.isInteger(draft.dayOfMonth) || draft.dayOfMonth < 1 || draft.dayOfMonth > 31) {
        notify('登録日を選んでください', 'error')
        return false
      }
      if (draft.type === TYPE_EXPENSE && !paymentMethods.some((method) => method.id === draft.paymentMethodId)) {
        notify('決済方法を選んでください', 'error')
        return false
      }
      const previous = draft.editingId ? await db.recurringTemplates.get(draft.editingId) : undefined
      await db.recurringTemplates.put({
        id: draft.editingId ?? newId(),
        title,
        amountYen,
        category: draft.category || DEFAULT_TITLE,
        type: draft.type === TYPE_INCOME ? TYPE_INCOME : TYPE_EXPENSE,
        paymentMethodId: draft.type === TYPE_INCOME ? '' : draft.paymentMethodId,
        dayOfMonth: draft.dayOfMonth,
        active: draft.active,
        autoPostFromMillis: automaticStart(draft.autoPost, draft.active, previous, new Date()),
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(draft.editingId ? '定期項目を更新しました' : '定期項目を追加しました')
      autoSync()
      if (!account?.token) await recordDueItems()
      return true
    },
    [account, autoSync, notify, paymentMethods, recordDueItems, reload],
  )

  /** 手動のままの項目をまとめて自動登録に切り替える。今日より前の登録日の分はさかのぼらない。 */
  const automateRecurringTemplates = useCallback(async () => {
    await db.transaction('rw', db.recurringTemplates, async () => {
      const manual = await db.recurringTemplates.filter((row) => !row.deleted && row.active && !row.autoPostFromMillis).toArray()
      await db.recurringTemplates.bulkPut(manual.map((row) => ({
        ...row, autoPostFromMillis: automaticStart(true, true, row, new Date()), updatedAt: now(),
      })))
    })
    await reload()
    notify('これからの登録日に自動で登録します')
    autoSync()
    if (!account?.token) await recordDueItems()
  }, [account, autoSync, notify, recordDueItems, reload])

  const deleteRecurringTemplate = useCallback(
    async (template: RecurringTemplate) => {
      await db.recurringTemplates.put({ ...template, deleted: true, updatedAt: now() })
      await reload()
      notify('定期項目を削除しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  const recurringRegistered = useCallback(
    (templateId: string, year: number, targetMonth: number) =>
      expenses.some((expense) => expense.source === recurringSource(templateId, year, targetMonth) && !expense.deleted),
    [expenses],
  )

  const applyPlanning = useCallback(async (operation: () => Promise<BulkPlanningResult>, label: string) => {
    try {
      const result = await operation()
      if (result.added) {
        await reload()
        autoSync()
      }
      notify(`${label}を${result.added}件登録しました${result.skipped ? `（登録済み・変更などで${result.skipped}件を除外）` : ''}`)
      return result
    } catch {
      notify('登録できませんでした。内容を確認して再度お試しください', 'error')
      return false as const
    }
  }, [autoSync, notify, reload])

  const copyBudgets = useCallback((source: string, target: string, reviewed: Budget[]) =>
    applyPlanning(() => copyMissingBudgets(source, target, reviewed, account?.uid), '予算'), [account?.uid, applyPlanning])

  const registerRecurringTemplates = useCallback((reviewed: RecurringTemplate[], year: number, targetMonth: number) =>
    applyPlanning(() => postRecurring(reviewed, year, targetMonth, 'batch'), '定期項目'), [applyPlanning])

  const registerRecurringTemplate = useCallback(
    async (template: RecurringTemplate, year: number, targetMonth: number, reviewedEquivalent?: Expense) => {
      try {
        const result = await postRecurring([template], year, targetMonth, { reviewedEquivalent })
        if (!result.added) {
          notify('登録済みか、内容が変わりました。決済方法と残高もご確認ください', 'error')
          return false
        }
        await reload()
        notify(`${template.title}を${targetMonth}月分として登録しました`)
        autoSync()
        return true
      } catch {
        notify('定期項目を登録できませんでした', 'error')
        return false
      }
    },
    [autoSync, notify, reload],
  )

  // ---------------- 予算 ----------------

  const saveBudget = useCallback(
    async (monthKey: string, category: string, amountYen: number) => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey) || !isPlanningAmount(amountYen)) {
        notify('予算額を入力してください', 'error')
        return false
      }
      const existing = budgets.find(
        (budget) => budget.monthKey === monthKey && budget.category === category,
      )
      // サーバーではIDが全ユーザー共通の主キーなので、ユーザーUIDも含める。
      // ログイン前に作る場合はUUIDを使い、別ユーザーとの衝突を避ける。
      const id = existing?.id ?? newBudgetId(account?.uid, monthKey, category)
      await db.budgets.put({ id, monthKey, category, amountYen, updatedAt: now(), deleted: false })
      await reload()
      notify('予算を保存しました')
      autoSync()
      return true
    },
    [account?.uid, autoSync, budgets, notify, reload],
  )

  const deleteBudget = useCallback(
    async (budget: Budget) => {
      await db.budgets.put({ ...budget, deleted: true, updatedAt: now() })
      await reload()
      notify('予算を削除しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  // ---------------- カード請求 ----------------

  const saveCardStatement = useCallback(
    async (draft: CardStatementDraft) => {
      const actualAmountYen = Number(draft.actualAmountYen)
      if (!draft.actualAmountYen.trim() || !draft.paymentMethodId || !Number.isSafeInteger(actualAmountYen) || actualAmountYen < 0 || actualAmountYen > 2_000_000_000 || !Number.isFinite(new Date(draft.withdrawalAtMillis).getTime()) || draft.status === 'paid' && !Number.isFinite(new Date(draft.paidAtMillis ?? draft.withdrawalAtMillis).getTime())) {
        notify('カードの確定請求額を入力してください', 'error')
        return false
      }
      if (draft.cashAccountId && !cashAccounts.some((row) => row.id === draft.cashAccountId)) { notify('口座を選び直してください', 'error'); return false }
      const id = `statement:${draft.paymentMethodId}:${draft.withdrawalAtMillis}`
      await db.cardStatements.put({
        id,
        paymentMethodId: draft.paymentMethodId,
        withdrawalAtMillis: draft.withdrawalAtMillis,
        actualAmountYen,
        status: draft.status,
        cashAccountId: draft.cashAccountId ?? '',
        paidAtMillis: draft.status === 'paid' ? draft.paidAtMillis ?? draft.withdrawalAtMillis : 0,
        note: draft.note.trim(),
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(draft.status === 'paid' ? '支払済みにしました' : '請求額を確定しました')
      autoSync()
      return true
    },
    [autoSync, cashAccounts, notify, reload],
  )

  const deleteCardStatement = useCallback(
    async (statement: CardStatement) => {
      await db.cardStatements.put({ ...statement, deleted: true, updatedAt: now() })
      await reload()
      notify('請求額を予定表示に戻しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  return {
    saveRecurringTemplate,
    automateRecurringTemplates,
    deleteRecurringTemplate,
    recurringRegistered,
    copyBudgets,
    registerRecurringTemplates,
    registerRecurringTemplate,
    saveBudget,
    deleteBudget,
    saveCardStatement,
    deleteCardStatement,
  }
}
