import assert from 'node:assert/strict'
import test from 'node:test'
import { memberBalances } from '../src/domain/ledger.ts'
import { formatSplitDate, splitHistory, splitShareText } from '../src/screens/splitDetails.ts'
import type { Expense, ExpenseSplit, Member, Settlement } from '../src/types.ts'

const lunchDate = new Date(2026, 11, 10, 12).getTime()
const receiptDate = new Date(2026, 11, 12, 19).getTime()
const member: Member = { id: 'member', name: '表示名', linkedUid: 'linked-user', deleted: false, updatedAt: 1 }
const lunch: Expense = {
  id: 'lunch', title: 'お店', amountYen: 4500, purchasedAtMillis: lunchDate, category: 'カテゴリ',
  source: '購入経路', type: 'expense', paymentMethodId: 'payment', deleted: false, updatedAt: 1,
}
const lunchSplit: ExpenseSplit = {
  id: 'lunch-split', expenseId: lunch.id, memberId: member.id, amountYen: 1500, deleted: false, updatedAt: 1,
}
const partialReceipt: Settlement = {
  id: 'receipt', memberId: member.id, amountYen: 500, dateMillis: receiptDate, cashAccountId: 'private-account',
  deleted: false, updatedAt: 1,
}

test('メンバーの負担額と一部受取を日付順に表示し、支出が欠けた割当も残す', () => {
  const expense = { ...lunch, id: 'deleted-expense', deleted: true }
  const missingExpenseSplit = { ...lunchSplit, id: 'orphan', expenseId: expense.id, amountYen: 200 }
  const rows = splitHistory(member.id, [lunch, expense], [
    lunchSplit, missingExpenseSplit,
    { ...lunchSplit, id: 'other-split', memberId: 'other' },
    { ...lunchSplit, id: 'deleted-split', deleted: true },
  ], [
    partialReceipt,
    { ...partialReceipt, id: 'other-receipt', memberId: 'other' },
    { ...partialReceipt, id: 'deleted-receipt', deleted: true },
  ])
  assert.deepEqual(rows.map((row) => [row.type, row.title, row.amountYen, row.dateMillis, row.cashAccountId]), [
    ['receipt', '清算の受取', 500, receiptDate, 'private-account'],
    ['split', 'お店', 1500, lunchDate, undefined],
    ['split', '支出の詳細なし', 200, null, undefined],
  ])
  assert.equal(formatSplitDate(rows[0].dateMillis), '2026/12/12')
  assert.equal(formatSplitDate(rows[2].dateMillis), '日付不明')
  const [balance] = memberBalances([member], [lunchSplit, missingExpenseSplit], [partialReceipt])
  assert.equal(balance.remaining, 1200)
  assert.equal(rows.filter((row) => row.type === 'split').reduce((sum, row) => sum + row.amountYen, 0), balance.charged)
})

test('共有文は残りを示し、選択した場合だけ支出名と日付を含める', () => {
  const rows = splitHistory(member.id, [lunch], [lunchSplit], [partialReceipt])
  const [balance] = memberBalances([member], [lunchSplit], [partialReceipt])
  const summary = splitShareText(balance, rows, false)
  assert.equal(summary, '割り勘の明細\n負担額 1,500円\n受取済み 500円\n残り 1,000円')

  const detailed = splitShareText(balance, rows, true)
  assert.match(detailed, /2026\/12\/12 清算の受取 500円/u)
  assert.match(detailed, /2026\/12\/10 お店 負担分 1,500円/u)
  assert.doesNotMatch(detailed, /private-account|linked-user|表示名|購入経路|カテゴリ|4,500/u)
  assert.match(splitShareText({ charged: 300, settled: 500, remaining: -200 }, [], false), /受取超過 200円/u)
})
