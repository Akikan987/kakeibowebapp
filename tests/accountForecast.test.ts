import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAccountForecast } from '../src/domain/accountForecast.ts'
import type { CardStatement, CardWithdrawal, CashAccount, Expense, PaymentMethod } from '../src/types.ts'

const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour).getTime()
const sync = { updatedAt: 1, deleted: false }
const account: CashAccount = { ...sync, id: 'bank', name: '口座', kind: 'bank', openingBalanceYen: 1_000, openedAtMillis: at(12, 1) }
const savings: CashAccount = { ...account, id: 'savings', name: '貯蓄', openingBalanceYen: 10_000 }
const method: PaymentMethod = { ...sync, id: 'card', name: 'カード', type: 'credit', closingDay: 31, paymentDay: 27, cashAccountId: 'bank' }
const withdrawal: CardWithdrawal = { methodId: 'card', methodName: 'カード', closingDay: 31, paymentDay: 27, withdrawalAtMillis: at(12, 27), amountYen: 200, expenseAmountYen: 200, chargeAmountYen: 0, itemCount: 1 }
const statement: CardStatement = { ...sync, id: 'statement', paymentMethodId: 'card', status: 'confirmed', withdrawalAtMillis: at(12, 27), actualAmountYen: 2_000, cashAccountId: 'savings', note: '' }
const deposit: Expense = { ...sync, id: 'deposit', title: '給与', category: '収入', type: 'income', source: 'manual', paymentMethodId: '', cashAccountId: 'bank', amountYen: 300, purchasedAtMillis: at(12, 27, 14) }
const data = { cashAccounts: [account, savings], expenses: [], prepaidCharges: [], cardStatements: [], accountTransfers: [], expenseRefunds: [], cardWithdrawals: [withdrawal], paymentMethods: [method] }

test('確定額と請求時の引落口座を使い、見込みを重複して計上しない', () => {
  const forecast = buildAccountForecast({ ...data, cardStatements: [statement] }, at(12, 12), 2026, 11)
  assert.equal(forecast.events.length, 1)
  assert.equal(forecast.events[0].status, 'confirmed')
  assert.equal(forecast.events[0].accountId, 'savings')
  assert.deepEqual(forecast.accounts.map((row) => row.endBalance), [1_000, 8_000])
})

test('支払済みを現在残高に一度だけ反映し、将来の日付の支払済みも予定額と二重にしない', () => {
  const paid: CardStatement = { ...statement, id: 'paid', status: 'paid', updatedAt: 3, paidAtMillis: at(12, 11) }
  const old = { ...paid, id: 'old', updatedAt: 2, actualAmountYen: 5_000 }
  const forecast = buildAccountForecast({ ...data, cardStatements: [old, paid, statement] }, at(12, 12), 2026, 11)
  assert.equal(forecast.events.length, 0)
  assert.equal(forecast.accounts[1].startBalance, 8_000)
  assert.equal(forecast.accounts[1].endBalance, 8_000)

  const future = buildAccountForecast({ ...data, cardStatements: [{ ...paid, paidAtMillis: at(12, 29) }] }, at(12, 12), 2026, 11)
  assert.deepEqual(future.events.map((row) => [row.date, row.status, row.amountYen]), [[at(12, 29, 0), 'recorded', -2_000]])
  assert.equal(future.accounts[1].endBalance, 8_000)
})

test('同日の入出金を相殺し、残高合計が正でも口座単位の不足額と日付を求める', () => {
  const forecast = buildAccountForecast({ ...data, expenses: [deposit], cardWithdrawals: [{ ...withdrawal, amountYen: 2_000 }] }, at(12, 27), 2026, 11)
  assert.equal(forecast.events.length, 2)
  assert.equal(forecast.accounts[0].endBalance, -700)
  assert.equal(forecast.points[forecast.points.length - 1].balance, 9_300)
  assert.deepEqual(forecast.shortage, { account, date: at(12, 27, 0), amountYen: 700 })
})

test('口座未指定の記録済み収入も予定に残し、カード利用を引き落としと二重に表示しない', () => {
  const unassigned = { ...deposit, cashAccountId: undefined }
  const creditExpense = { ...unassigned, id: 'future-credit', type: 'expense', paymentMethodId: 'card' }
  const forecast = buildAccountForecast({ ...data, expenses: [unassigned, creditExpense] }, at(12, 12), 2026, 11)
  const recorded = forecast.events.filter((row) => row.status === 'recorded')
  assert.deepEqual(recorded.map((row) => [row.accountId, row.amountYen]), [[undefined, 300]])
  assert.equal(forecast.accounts[0].endBalance, 800)
})

test('支払いの期日経過と引落口座未指定を残高予測から外し、確認用の予定に残す', () => {
  const overdue = { ...withdrawal, withdrawalAtMillis: at(12, 11) }
  const forecast = buildAccountForecast({
    ...data, cardWithdrawals: [overdue, withdrawal], cardStatements: [{ ...statement, cashAccountId: undefined }],
  }, at(12, 12), 2026, 11)
  assert.equal(forecast.overdue.length, 1)
  assert.equal(forecast.events.length, 1)
  assert.equal(forecast.events[0].accountId, undefined)
  assert.deepEqual(forecast.accounts.map((row) => row.endBalance), [1_000, 10_000])
})

test('翌月の開始残高にはそれ以前の予定を反映し、表示する月の末日までを集計する', () => {
  const january = { ...deposit, id: 'january', purchasedAtMillis: at(13, 31, 23) }
  const february = { ...deposit, id: 'february', purchasedAtMillis: at(14, 1, 0) }
  const forecast = buildAccountForecast({ ...data, expenses: [deposit, january, february] }, at(12, 12), 2027, 0)
  assert.equal(forecast.accounts[0].startBalance, 1_100)
  assert.equal(forecast.accounts[0].endBalance, 1_400)
  assert.deepEqual(forecast.events.map((row) => row.date), [at(13, 31, 0)])
})

test('将来開始する口座の開始残高を指定日に反映し、開始日より前の引き落としは反映しない', () => {
  const forecast = buildAccountForecast({ ...data, cashAccounts: [{ ...account, openedAtMillis: at(12, 28) }] }, at(12, 12), 2026, 11)
  assert.equal(forecast.points[0].balance, 0)
  assert.equal(forecast.accounts[0].startBalance, undefined)
  assert.equal(forecast.accounts[0].endBalance, 1_000)
  assert.equal(forecast.events[0].accountId, undefined)
})

test('開始日と同日なら、開始時刻以降の引き落としだけを残高に反映する', () => {
  const afterWithdrawal = buildAccountForecast({ ...data, cashAccounts: [{ ...account, openedAtMillis: at(12, 27, 13) }] }, at(12, 12), 2026, 11)
  assert.equal(afterWithdrawal.accounts[0].endBalance, 1_000)
  assert.equal(afterWithdrawal.events[0].accountId, undefined)

  const atWithdrawal = buildAccountForecast({ ...data, cashAccounts: [{ ...account, openedAtMillis: at(12, 27) }] }, at(12, 12), 2026, 11)
  assert.equal(atWithdrawal.accounts[0].endBalance, 800)
  assert.equal(atWithdrawal.events[0].accountId, account.id)
})
