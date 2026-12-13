import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAccountForecast } from '../src/domain/accountForecast.ts'
import { simulatePurchase } from '../src/domain/purchaseSimulation.ts'
import type { CardWithdrawal, CashAccount, Expense, PaymentMethod, Settlement } from '../src/types.ts'

const at = (day: number, hour = 0) => new Date(2026, 2, day, hour).getTime()
const active = { deleted: false, updatedAt: 1 }
const wallet: CashAccount = { ...active, id: 'wallet', name: '財布', kind: 'wallet', openingBalanceYen: 1_000, openedAtMillis: at(1) }
const bank: CashAccount = { ...wallet, id: 'bank', name: '銀行', openingBalanceYen: 10_000, kind: 'bank' }
const card: PaymentMethod = { ...active, id: 'card', name: 'カード', type: 'credit', closingDay: 31, paymentDay: 16, cashAccountId: wallet.id }
const withdrawal: CardWithdrawal = {
  methodId: card.id, methodName: card.name, closingDay: 31, paymentDay: 16, withdrawalAtMillis: at(16, 12),
  amountYen: 800, expenseAmountYen: 800, chargeAmountYen: 0, itemCount: 1,
}
const expense = (id: string, day: number, amountYen: number, type: 'income' | 'expense', cashAccountId = wallet.id): Expense => ({
  ...active, id, title: id, category: '', type, source: 'manual', paymentMethodId: '', cashAccountId,
  amountYen, purchasedAtMillis: at(day, 14),
})
const data = {
  cashAccounts: [wallet, bank], expenses: [], prepaidCharges: [], cardStatements: [], accountTransfers: [], expenseRefunds: [],
  cardWithdrawals: [], paymentMethods: [card],
}

test('選択した財布だけを対象に支払日・引落日を反映し、購入後の不足と期間内の最低残高を求める', () => {
  const forecast = buildAccountForecast({ ...data, cardWithdrawals: [withdrawal], expenses: [
    expense('deposit', 16, 300, 'income'), expense('utilities', 20, 500, 'expense'),
    expense('more-spending', 22, 50, 'expense'), expense('late-deposit', 26, 700, 'income'),
    expense('other-account', 20, 5000, 'income', bank.id),
  ] }, at(9, 13), 2026, 2)

  assert.deepEqual(simulatePurchase(forecast, wallet.id, '2026-03-12', 200), {
    date: at(12), availableBalance: 1_000, balanceAfterPayment: 800,
    lowestBalance: { date: at(22), balance: -250 }, firstShortage: { date: at(20), amountYen: 200 },
  })
  assert.deepEqual(simulatePurchase(forecast, wallet.id, '2026-03-16', 600), {
    date: at(16), availableBalance: 500, balanceAfterPayment: -100,
    lowestBalance: { date: at(22), balance: -650 }, firstShortage: { date: at(16), amountYen: 100 },
  })
  assert.equal(forecast.accounts[0].endBalance, 650)
})

test('開始日の残高と当日の入金・清算受取を反映し、支払後の残高がゼロなら不足としない', () => {
  const futureWallet = { ...wallet, openedAtMillis: at(12, 9), openingBalanceYen: 300 }
  const settlement: Settlement = { ...active, id: 'receipt', memberId: 'member', cashAccountId: wallet.id, amountYen: 50, dateMillis: at(12, 16) }
  const forecast = buildAccountForecast({ ...data, cashAccounts: [futureWallet], expenses: [expense('deposit', 12, 50, 'income')], settlements: [settlement] }, at(9), 2026, 2)
  assert.equal(forecast.accounts[0].startBalance, undefined)
  assert.deepEqual(simulatePurchase(forecast, wallet.id, '2026-03-12', 400), {
    date: at(12), availableBalance: 400, balanceAfterPayment: 0,
    lowestBalance: { date: at(12), balance: 0 }, firstShortage: undefined,
  })
  assert.deepEqual(simulatePurchase(forecast, wallet.id, '2026-03-11', 100), { error: 'beforeOpening' })
})

test('表示期間外・存在しない日付・口座未指定・範囲外の金額を拒否する', () => {
  const forecast = buildAccountForecast(data, at(9, 13), 2026, 2)
  for (const date of ['', '2026-03-08', '2026-03-32', '2026-04-01', '2026-03-09T00:00:00Z']) {
    assert.deepEqual(simulatePurchase(forecast, wallet.id, date, 100), { error: 'date' })
  }
  const april = buildAccountForecast(data, at(9, 13), 2026, 3)
  assert.deepEqual(simulatePurchase(april, wallet.id, '2026-04-31', 100), { error: 'date' })
  assert.deepEqual(simulatePurchase(forecast, 'deleted', '2026-03-12', 100), { error: 'account' })
  for (const amount of [0, -1, 1.5, Infinity, 2_000_000_001]) {
    assert.deepEqual(simulatePurchase(forecast, wallet.id, '2026-03-12', amount), { error: 'amount' })
  }
  assert.deepEqual(simulatePurchase(forecast, wallet.id, '2026-03-31', 100), {
    date: at(31), availableBalance: 1_000, balanceAfterPayment: 900,
    lowestBalance: { date: at(31), balance: 900 }, firstShortage: undefined,
  })
})
