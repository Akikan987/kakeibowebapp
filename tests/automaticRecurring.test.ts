import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { KakeiboDB } from '../src/db.ts'
import { automaticMonths, automaticStart } from '../src/domain/planning.ts'
import { postAutomaticRecurring, postRecurring } from '../src/domain/planningPersistence.ts'
import type { PaymentMethod, RecurringTemplate } from '../src/types.ts'

const at = (year: number, month: number, day: number, hour = 9) => new Date(year, month - 1, day, hour)
const template = (extra: Partial<RecurringTemplate> = {}): RecurringTemplate => ({
  id: 'rent', title: '家賃', amountYen: 80_000, category: '住居', type: 'expense', paymentMethodId: 'cash',
  dayOfMonth: 25, active: true, autoPostFromMillis: at(2026, 10, 1, 0).getTime(), updatedAt: 1, deleted: false, ...extra,
})
const method = (id: string, type: PaymentMethod['type']): PaymentMethod =>
  ({ id, name: id, type, closingDay: 0, paymentDay: 0, updatedAt: 1, deleted: false })

async function ledger(t: { after: (fn: () => Promise<void>) => void }, ...templates: RecurringTemplate[]) {
  const db = new KakeiboDB(`auto-${crypto.randomUUID()}`)
  t.after(() => db.delete())
  await db.paymentMethods.bulkPut([method('cash', 'cash'), method('card', 'prepaid')])
  await db.recurringTemplates.bulkPut(templates)
  const run = (today: Date) => postAutomaticRecurring(db, today)
  const ids = async () => (await db.expenses.filter((row) => !row.deleted).toArray()).map((row) => row.id).sort()
  return { db, run, ids }
}

test('records each due month once, on its due date, and never early', async (t) => {
  const { db, run, ids } = await ledger(t, template())
  assert.equal(await run(at(2026, 10, 24, 23)), 0)
  assert.equal(await run(at(2026, 10, 25, 0)), 1)
  assert.equal(await run(at(2026, 10, 25, 12)), 0)
  assert.equal(await run(at(2026, 12, 26)), 2) // the app was closed for two months
  assert.deepEqual(await ids(), ['recurring:rent:2026-10', 'recurring:rent:2026-11', 'recurring:rent:2026-12'])
  const entry = await db.expenses.get('recurring:rent:2026-11')
  assert.equal(entry?.purchasedAtMillis, at(2026, 11, 25, 12).getTime())
  assert.deepEqual([entry?.amountYen, entry?.paymentMethodId, entry?.category], [80_000, 'cash', '住居'])
})

test('a short month uses its last day', async (t) => {
  const { run, ids } = await ledger(t, template({ dayOfMonth: 31, autoPostFromMillis: at(2027, 2, 1, 0).getTime() }))
  assert.equal(await run(at(2027, 2, 27)), 0)
  assert.equal(await run(at(2027, 2, 28)), 1)
  assert.deepEqual(await ids(), ['recurring:rent:2027-02'])
})

test('entries the user removed, wrote by hand or recorded manually are left alone', async (t) => {
  const { db, run, ids } = await ledger(t, template(), template({ id: 'net', title: 'ネット', amountYen: 5000 }))
  assert.equal(await run(at(2026, 10, 26)), 2)
  await db.expenses.update('recurring:rent:2026-10', { deleted: true, updatedAt: 5 })
  assert.equal(await run(at(2026, 10, 27)), 0)
  assert.deepEqual(await ids(), ['recurring:net:2026-10'])

  const same = (await db.expenses.get('recurring:net:2026-10'))!
  await db.expenses.put({ ...same, id: 'by-hand', source: 'manual', purchasedAtMillis: at(2026, 11, 3).getTime() })
  await postRecurring([(await db.recurringTemplates.get('rent'))!], 2026, 11, {}, db, at(2026, 11, 1))
  assert.equal(await run(at(2026, 11, 26)), 0)
  assert.deepEqual(await ids(), ['by-hand', 'recurring:net:2026-10', 'recurring:rent:2026-11'])
})

test('manual, paused, deleted and unusable items are not recorded', async (t) => {
  const { db, run } = await ledger(t,
    template({ id: 'manual', autoPostFromMillis: 0 }), template({ id: 'older-app', autoPostFromMillis: undefined }),
    template({ id: 'paused', active: false }), template({ id: 'deleted', deleted: true }),
    template({ id: 'no-method', paymentMethodId: 'gone' }), template({ id: 'prepaid', paymentMethodId: 'card' }))
  assert.equal(await run(at(2026, 10, 26)), 0)
  assert.equal(await db.expenses.count(), 0)
})

test('two devices create the same entry', async (t) => {
  const [a, b] = [await ledger(t, template()), await ledger(t, template())]
  await a.run(at(2026, 10, 26))
  await b.run(at(2026, 10, 26, 20))
  assert.deepEqual(await a.ids(), await b.ids())
})

test('turning it on or resuming never reaches back, and editing keeps the start', () => {
  const today = at(2026, 12, 22, 16)
  const start = at(2026, 12, 22, 0).getTime()
  assert.equal(automaticStart(false, true, template(), today), 0)
  assert.equal(automaticStart(true, true, undefined, today), start)
  assert.equal(automaticStart(true, true, template({ autoPostFromMillis: 0 }), today), start)
  assert.equal(automaticStart(true, true, template({ active: false }), today), start)
  assert.equal(automaticStart(true, true, template({ autoPostFromMillis: 123 }), today), 123)
  assert.deepEqual(automaticMonths(template({ dayOfMonth: 5, autoPostFromMillis: start }), today), [])
  assert.deepEqual(automaticMonths(template({ dayOfMonth: 22, autoPostFromMillis: start }), today), [{ year: 2026, month: 12 }])
  assert.equal(automaticMonths(template({ autoPostFromMillis: 1 }), today).length, 11) // capped at a year, December not due
})
