import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildBudgetCopyPlan, findEquivalentRecurringEntry, isRecurringDue, monthKeyOf, recurringDueDate, recurringSource,
} from '../src/domain/planning.ts'
import type { Budget, Expense, RecurringTemplate } from '../src/types.ts'

const december = monthKeyOf(2025, 12)
const january = monthKeyOf(2026, 1)
const budget = (id: string, monthKey: string, category: string, settings: Partial<Budget> = {}): Budget =>
  ({ id, monthKey, category, amountYen: 20_000, deleted: false, updatedAt: 1, ...settings })

test('前月分のコピー候補は年をまたいで月全体と未設定の品目だけを追加する', () => {
  const overall = budget('old-total', december, '')
  const food = budget('old-food', december, '食費')
  const rent = budget('old-rent', december, '住居')
  const { eligible, existing } = buildBudgetCopyPlan([
    overall, food, rent, budget('new-food', january, '食費'),
    budget('deleted-rent', january, '住居', { deleted: true }),
    budget('deleted-source', december, '日用品', { deleted: true }),
    budget('invalid-source', december, 'その他', { amountYen: 0 }),
  ], december, january)
  assert.deepEqual(eligible.map((row) => row.id), [overall.id, rent.id])
  assert.deepEqual(existing.map((row) => row.id), [food.id])
})

test('古い同期で同じ品目の予算が重複した場合は、前月の最新の予算を一つだけ候補にする', () => {
  const newest = budget('recent', december, '食費', { updatedAt: 2, amountYen: 32_000 })
  const older = budget('older', december, '食費')
  assert.deepEqual(buildBudgetCopyPlan([newest, older], december, january).eligible, [newest])
})

test('定期項目の31日は月末に収まり、登録時刻より前でも当日なら候補になる', () => {
  assert.equal(recurringDueDate(2025, 2, 31).getDate(), 28)
  assert.equal(recurringDueDate(2024, 2, 31).getDate(), 29)
  assert.equal(isRecurringDue(2025, 2, 31, new Date(2025, 1, 27, 23, 59)), false)
  assert.equal(isRecurringDue(2025, 2, 31, new Date(2025, 1, 28, 0, 1)), true)
  assert.equal(isRecurringDue(2025, 2, 31, new Date(2025, 2, 1)), true)
  assert.equal(isRecurringDue(2025, 4, 1, new Date(2025, 2, 31, 23, 59)), false)
})

test('自動候補から、同じ月に手動入力や取込で記録された同名・同額・同種の明細を見つける', () => {
  const template: RecurringTemplate = {
    id: 'rent', updatedAt: 1, deleted: false, active: true, title: 'ＲＥＮＴ', dayOfMonth: 27,
    amountYen: 80_000, type: 'expense', category: '住居', paymentMethodId: 'bank',
  }
  const imported: Expense = {
    id: 'entry', source: 'mail:entry', updatedAt: 1, deleted: false, type: 'expense', title: ' rent ',
    amountYen: 80_000, category: 'その他', paymentMethodId: 'card', purchasedAtMillis: new Date(2026, 0, 26).getTime(),
  }
  const other = [
    { ...imported, id: 'deleted', deleted: true },
    { ...imported, id: 'different-type', type: 'income' },
    { ...imported, id: 'different-amount', amountYen: 81_000 },
    { ...imported, id: 'different-title', title: '別の支払い' },
    { ...imported, id: 'previous-month', purchasedAtMillis: new Date(2025, 11, 31, 23, 59).getTime() },
    { ...imported, id: 'next-month', purchasedAtMillis: new Date(2026, 1, 1).getTime() },
    { ...imported, id: 'other-template', source: recurringSource('other', 2026, 1) },
  ]
  assert.equal(recurringSource(template.id, 2026, 1), 'recurring:rent:2026-01')
  assert.equal(findEquivalentRecurringEntry(template, other, 2026, 1), undefined)
  assert.equal(findEquivalentRecurringEntry(template, [...other, imported], 2026, 1), imported)
})
