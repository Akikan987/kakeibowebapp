import assert from 'node:assert/strict'
import test from 'node:test'
import { todayOverview } from '../src/domain/today.ts'
import { entryFromExpense } from '../src/entries/fromExpense.ts'

test('今日を含む月末までの予算を円単位で切り捨てて表示する', () => {
  const december = { year: 2026, month: 12 }
  const date = new Date(2026, 11, 12, 7)
  const result = todayOverview(date, december, 30000, 1499)
  assert.equal(result.daily, 1425)
  assert.equal(result.remaining, 28501)
  assert.equal(result.greeting, 'おはようございます')
  assert.equal(todayOverview(date, december, undefined, 0).daily, undefined)
  assert.equal(todayOverview(date, { year: 2025, month: 12 }, 10000, 0).daily, undefined)
  assert.equal(todayOverview(date, december, 1000, 1500).daily, 0)
  assert.equal(todayOverview(date, december, 1000, 1500).remaining, -500)
  assert.equal(todayOverview(new Date(2024, 1, 29), { year: 2024, month: 2 }, 4000, 300).daily, 3700)
})

test('ホーム・履歴からの編集は元の口座、決済、取込元、立替を引き継ぐ', () => {
  const base = { deleted: false, updatedAt: 123 }
  const expense = { ...base, id: 'entry', title: 'カフェ', category: '食費', type: 'expense', amountYen: 800,
    paymentMethodId: 'cash', cashAccountId: 'wallet', purchasedAtMillis: 321, source: 'import' }
  const rows = [{ ...base, id: 'split', expenseId: 'entry', memberId: 'friend', amountYen: 400 }]
  const draft = entryFromExpense(expense, rows)
  assert.equal(draft.cashAccountId, 'wallet')
  assert.equal(draft.source, expense.source)
  assert.equal(draft.paymentMethodId, 'cash')
  assert.equal(draft.purchasedAtMillis, 321)
  assert.equal(draft.editingId, 'entry')
  assert.deepEqual(draft.splits, [{ memberId: 'friend', amount: '400' }])
  const copy = entryFromExpense(expense, rows, true)
  assert.equal(copy.cashAccountId, undefined)
  assert.equal(copy.editingId, null)
  assert.equal(copy.source, 'manual')
})
