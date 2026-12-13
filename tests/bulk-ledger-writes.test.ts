import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { KakeiboDB } from '../src/db.ts'
import { copyMissingBudgets, postRecurring } from '../src/domain/planningPersistence.ts'
import { writeReviewedPayment } from '../src/entries/reviewedPayment.ts'
import type { Expense, PaymentMethod, RecurringTemplate } from '../src/types.ts'

const base = { updatedAt: 10, deleted: false }
const month = new Date(2026, 11, 13, 12)
const method: PaymentMethod = { ...base, id: 'credit', name: 'カード', type: 'credit', closingDay: 31, paymentDay: 25, cardLastFour: '1234' }
const draft: Expense = { ...base, id: 'item', title: '明細', amountYen: 500, source: 'financial-message:v1:' + 'a'.repeat(64), type: 'expense', category: '食費', paymentMethodId: method.id, purchasedAtMillis: month.getTime() }
const template: RecurringTemplate = { ...base, id: 'monthly', title: '会費', amountYen: 7000, type: 'expense', category: '食費', paymentMethodId: method.id, active: true, dayOfMonth: 6 }

async function fixture(run: (db: KakeiboDB) => Promise<void>) {
  const db = new KakeiboDB('bulk-writes-' + crypto.randomUUID())
  try {
    await db.paymentMethods.put(method)
    await db.categories.put({ ...base, id: 'food', name: '食費', position: 0 })
    await run(db)
  } finally { await db.delete() }
}

test('Gmail候補は同時に2回保存しても1件。品目やカードが変わった候補は保存しない', () => fixture(async db => {
  const results = await Promise.allSettled([writeReviewedPayment(draft, method, () => true, db),
    writeReviewedPayment({ ...draft, id: 'parallel' }, method, () => true, db)])
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1)
  await assert.rejects(writeReviewedPayment({ ...draft, id: 'stale-card', amountYen: 600 }, { ...method, cardLastFour: '9876' }, () => true, db))
  await db.categories.update('food', { deleted: true })
  await assert.rejects(writeReviewedPayment({ ...draft, id: 'stale-category', amountYen: 600 }, method, () => true, db))
  assert.equal(await db.expenses.count(), 1)
  assert.equal(await db.expenseSplits.count(), 0)
}))

test('Gmailの保存中にアカウント確認が失敗したら明細をロールバックする', () => fixture(async db => {
  let ownerChecks = 0
  await assert.rejects(writeReviewedPayment(draft, method, () => ++ownerChecks < 3, db))
  assert.equal(ownerChecks, 3)
  assert.equal(await db.expenses.count(), 0)
}))

test('予算を並行コピーしても上書きや二重登録がないことを確認する', () => fixture(async db => {
  const food = { ...base, id: 'food-budget', monthKey: '2026-11', category: '食費', amountYen: 4000 }
  const overall = { ...food, id: 'monthly-budget', category: '', amountYen: 9000 }
  const existing = { ...food, id: 'new-food', monthKey: '2026-12', amountYen: 3000 }
  await db.budgets.bulkPut([food, overall, existing])
  const plans = await Promise.all([1,2].map(() => copyMissingBudgets('2026-11','2026-12',[food,overall],'owner',db)))
  assert.equal(plans[0].added + plans[1].added, 1)
  assert.deepEqual(await db.budgets.get(existing.id), existing)
  assert.equal(await db.budgets.where('monthKey').equals('2026-12').count(), 2)
}))

test('定期項目の確認中に同じ明細が追加されたら、単件でも明示確認まで保存しない', () => fixture(async db => {
  const equivalent = { ...draft, amountYen: template.amountYen, source: 'manual', title: template.title }
  await db.recurringTemplates.put(template)
  await db.expenses.put(equivalent)
  assert.deepEqual(await postRecurring([template],2026,12,'batch',db,month),{added:0,skipped:1})
  assert.deepEqual(await postRecurring([template],2026,12,{},db,month),{added:0,skipped:1})
  assert.deepEqual(await postRecurring([template],2026,12,{reviewedEquivalent:{...equivalent,updatedAt:9}},db,month),{added:0,skipped:1})
  assert.deepEqual(await postRecurring([template],2026,12,{reviewedEquivalent:equivalent},db,month),{added:1,skipped:0})
  assert.deepEqual(await postRecurring([template],2026,12,{reviewedEquivalent:equivalent},db,month),{added:0,skipped:1})
}))
