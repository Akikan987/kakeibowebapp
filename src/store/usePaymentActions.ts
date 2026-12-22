import { useCallback } from 'react'
import { DEFAULT_CASH_METHOD_ID, DEFAULT_OTHER_METHOD_ID, db } from '../db'
import { normalizePaymentNetworks, validPaymentNetworks } from '../paymentNetworks'
import { newId, now, type PaymentMethod, type PrepaidCharge } from '../types'
import type { StoreContext } from './context'
import type { PaymentMethodDraft, PrepaidChargeDraft } from './contract'

/** Payment methods and prepaid top-ups. */
export function usePaymentActions({
  cashAccounts, expenseRefunds, expenses, paymentMethods, prepaidCharges, cardStatements, notify, reload, autoSync,
}: StoreContext) {
  // ---------------- 決済方法・プリペイド ----------------

  const savePaymentMethod = useCallback(
    async (draft: PaymentMethodDraft) => {
      const name = draft.name.trim()
      if (!name) {
        notify('決済方法の名前を入力してください', 'error')
        return false
      }
      if (
        paymentMethods.some(
          (method) => method.id !== draft.editingId && method.name === name,
        )
      ) {
        notify(`「${name}」は既に登録されています`, 'error')
        return false
      }
      if (
        draft.type === 'credit' &&
        (draft.closingDay < 1 ||
          draft.closingDay > 31 ||
          draft.paymentDay < 1 ||
          draft.paymentDay > 31)
      ) {
        notify('クレジットは締め日と引き落とし日を選んでください', 'error')
        return false
      }
      const existing = draft.editingId
        ? paymentMethods.find((method) => method.id === draft.editingId)
        : undefined
      if (draft.cashAccountId && !cashAccounts.some((row) => row.id === draft.cashAccountId)) { notify('口座を選び直してください', 'error'); return false }
      if (existing && [DEFAULT_CASH_METHOD_ID, DEFAULT_OTHER_METHOD_ID].includes(existing.id) && existing.type !== draft.type) { notify('標準の決済方法は種類を変更できません', 'error'); return false }
      const cardLastFour = draft.type === 'cash' ? '' : draft.cardLastFour.trim()
      if (draft.paymentNetworks !== undefined && !validPaymentNetworks(draft.paymentNetworks)) {
        notify('利用するタッチ決済を選び直してください', 'error')
        return false
      }
      const paymentNetworks = ['credit', 'debit', 'prepaid'].includes(draft.type)
        ? normalizePaymentNetworks(draft.paymentNetworks ?? existing?.paymentNetworks) : []
      if (!/^([0-9]{4})?$/.test(cardLastFour)) {
        notify('カード末尾は半角数字4桁で入力してください', 'error')
        return false
      }
      const isUsed = existing
        ? expenses.some((expense) => expense.paymentMethodId === existing.id) ||
          expenseRefunds.some((refund) => refund.paymentMethodId === existing.id) ||
          cardStatements.some((statement) => statement.paymentMethodId === existing.id) ||
          prepaidCharges.some(
            (charge) =>
              charge.prepaidMethodId === existing.id ||
              charge.fundingMethodId === existing.id,
          )
        : false
      if (existing && isUsed && existing.type !== draft.type) {
        notify('使用済みの決済方法は種類を変更できません', 'error')
        return false
      }
      await db.paymentMethods.put({
        id: draft.editingId ?? newId(),
        name,
        type: draft.type,
        closingDay: draft.type === 'credit' ? draft.closingDay : 0,
        paymentDay: draft.type === 'credit' ? draft.paymentDay : 0,
        cardLastFour,
        paymentNetworks,
        paymentNetworksKnown: !existing || existing.paymentNetworksKnown === true,
        cashAccountId: draft.type === 'prepaid' ? '' : draft.cashAccountId ?? existing?.cashAccountId ?? '',
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(draft.editingId ? '決済方法を更新しました' : '決済方法を追加しました')
      autoSync()
      return true
    },
    [autoSync, cardStatements, cashAccounts, expenseRefunds, expenses, notify, paymentMethods, prepaidCharges, reload],
  )

  const deletePaymentMethod = useCallback(
    async (method: PaymentMethod) => {
      if (
        method.id === DEFAULT_CASH_METHOD_ID ||
        method.id === DEFAULT_OTHER_METHOD_ID ||
        expenses.some((expense) => expense.paymentMethodId === method.id) ||
        expenseRefunds.some((refund) => refund.paymentMethodId === method.id) ||
        cardStatements.some((statement) => statement.paymentMethodId === method.id) ||
        prepaidCharges.some(
          (charge) =>
            charge.prepaidMethodId === method.id ||
            charge.fundingMethodId === method.id,
        )
      ) {
        notify('使用中の決済方法は削除できません', 'error')
        return
      }
      await db.paymentMethods.put({ ...method, deleted: true, updatedAt: now() })
      await reload()
      notify('決済方法を削除しました')
      autoSync()
    },
    [autoSync, cardStatements, expenseRefunds, expenses, notify, prepaidCharges, reload],
  )

  const recordPrepaidCharge = useCallback(
    async (draft: PrepaidChargeDraft) => {
      const amount = parseInt(draft.amountYen, 10)
      const prepaid = paymentMethods.find(
        (method) =>
          method.id === draft.prepaidMethodId && method.type === 'prepaid',
      )
      if (!prepaid) {
        notify('チャージ先のプリペイドを選んでください', 'error')
        return false
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        notify('チャージ額を入力してください', 'error')
        return false
      }
      if (draft.fundingMethodId === draft.prepaidMethodId) {
        notify('チャージ元には別の決済方法を選んでください', 'error')
        return false
      }
      if (
        draft.fundingMethodId &&
        !paymentMethods.some((method) => method.id === draft.fundingMethodId)
      ) {
        notify('チャージに使った決済方法を選んでください', 'error')
        return false
      }
      await db.prepaidCharges.put({
        id: newId(),
        prepaidMethodId: prepaid.id,
        fundingMethodId: draft.fundingMethodId,
        cashAccountId: (() => { const method = paymentMethods.find((m) => m.id === draft.fundingMethodId); return method && !['credit', 'prepaid'].includes(method.type) ? method.cashAccountId ?? '' : '' })(),
        amountYen: amount,
        chargedAtMillis: draft.chargedAtMillis,
        note: draft.note.trim(),
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(`${prepaid.name}にチャージしました`)
      autoSync()
      return true
    },
    [autoSync, notify, paymentMethods, reload],
  )

  const deletePrepaidCharge = useCallback(
    async (charge: PrepaidCharge) => {
      await db.prepaidCharges.put({ ...charge, deleted: true, updatedAt: now() })
      await reload()
      notify('チャージ記録を取り消しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  return {
    savePaymentMethod,
    deletePaymentMethod,
    recordPrepaidCharge,
    deletePrepaidCharge,
  }
}
