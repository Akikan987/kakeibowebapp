import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { KakeiboDB } from '../src/db.ts'
import { exchangeChanges, FULL_COMPARE_INTERVAL_MS, planSync, recordHash, SyncProgressDB, type SyncPlan } from '../src/sync/delta.ts'
import { applySyncChanges, readSyncSnapshot } from '../src/sync/local.ts'
import { SYNC_TABLE_NAMES, type SyncTables } from '../src/sync/types.ts'
import type { Expense, SyncBase } from '../src/types.ts'

const expense = (id: string, updatedAt = 1, amountYen = 100): Expense => ({
  id, updatedAt, amountYen, deleted: false, title: 'test', category: '食費',
  source: 'manual', type: 'expense', paymentMethodId: '', purchasedAtMillis: 1, cashAccountId: '',
})
const none = () => Object.fromEntries(SYNC_TABLE_NAMES.map((name) => [name, []])) as unknown as SyncTables

/** Follows the API: last writer wins, unchanged uploads are omitted, a cursor returns later writes. */
class FakeServer {
  rows = new Map<string, { row: SyncBase; written: number }>()
  clock = 0
  epoch = 'e1'
  knowsCursors = true
  plans: { cursor: string; sent: string[] }[] = []

  answer(plan: SyncPlan) {
    this.plans.push({ cursor: plan.cursor, sent: SYNC_TABLE_NAMES.flatMap((name) => plan.changes[name].map((row) => row.id)) })
    this.clock += 1
    const submitted = new Map<string, SyncBase>()
    for (const name of SYNC_TABLE_NAMES) for (const row of plan.changes[name] as SyncBase[]) {
      const key = `${name}/${row.id}`
      submitted.set(key, row)
      const saved = this.rows.get(key)
      if ((!saved || row.updatedAt >= saved.row.updatedAt) && JSON.stringify(saved?.row) !== JSON.stringify(row)) {
        this.rows.set(key, { row, written: this.clock })
      }
    }
    const [epoch, position] = plan.cursor.split('.')
    const full = !this.knowsCursors || epoch !== this.epoch
    const changes = none()
    for (const [key, { row, written }] of this.rows) {
      const sent = submitted.get(key)
      if ((full || written > Number(position) || sent) && JSON.stringify(sent) !== JSON.stringify(row)) {
        (changes[key.split('/')[0] as keyof SyncTables] as SyncBase[]).push(row)
      }
    }
    return { changes, full, cursor: this.knowsCursors ? `${this.epoch}.${this.clock}` : '' }
  }
}

async function device(t: { after: (fn: () => Promise<void>) => void }, server: FakeServer) {
  const name = `delta-${crypto.randomUUID()}`
  const db = new KakeiboDB(name)
  const progress = new SyncProgressDB(name)
  await db.open()
  t.after(async () => { await db.delete(); await progress.delete() })
  const sync = (owner = 'me', send = async (plan: SyncPlan) => server.answer(plan)) => exchangeChanges(progress, owner, {
    read: () => readSyncSnapshot(db), apply: (changes) => applySyncChanges(changes, db), send, isCurrent: () => true,
  })
  return { db, progress, sync }
}

test('record hash ignores property order and notices every value', () => {
  assert.equal(recordHash({ a: 1, b: ['x'] }), recordHash({ b: ['x'], a: 1 }))
  const variants = [{ a: 1 }, { a: 2 }, { a: '1' }, { b: 1 }, { a: ['x'] }, { a: ['x', 'y'] }, { a: true }]
  assert.equal(new Set(variants.map(recordHash)).size, variants.length)
})

test('after the first sync only changed records travel in each direction', async (t) => {
  const server = new FakeServer()
  const [a, b] = [await device(t, server), await device(t, server)]
  await a.db.expenses.bulkPut(Array.from({ length: 50 }, (_, i) => expense(`e${i}`)))
  await a.sync()
  await b.sync()
  assert.equal(await b.db.expenses.count(), 50)

  await a.db.expenses.update('e3', { amountYen: 500, updatedAt: 9 })
  await a.sync()
  assert.deepEqual(server.plans.at(-1)!.sent, ['e3'])
  const received = await b.sync()
  assert.deepEqual(received?.answer.changes.expenses.map((row) => row.id), ['e3'])
  assert.equal((await b.db.expenses.get('e3'))?.amountYen, 500)
  await b.sync()
  assert.deepEqual(server.plans.at(-1)!.sent, [])
  assert.notEqual(server.plans.at(-1)!.cursor, '')
})

test('an edit made while a request is in flight is sent next time', async (t) => {
  const server = new FakeServer()
  const a = await device(t, server)
  await a.db.expenses.put(expense('a'))
  await a.sync('me', async (plan) => { await a.db.expenses.put(expense('a', 5, 700)); return server.answer(plan) })
  await a.sync()
  assert.deepEqual(server.plans.at(-1)!.sent, ['a'])
  assert.equal((server.rows.get('expenses/a')!.row as Expense).amountYen, 700)
})

test('a failed request changes nothing, and a refused one is retried in full', async (t) => {
  const server = new FakeServer()
  const a = await device(t, server)
  await a.db.expenses.bulkPut([expense('a'), expense('b')])
  await a.sync()
  await a.db.expenses.put(expense('c'))
  await assert.rejects(a.sync('me', async () => { throw new TypeError('offline') }))
  await a.sync('me', async (plan) => { assert.deepEqual(plan.changes.expenses.map((row) => row.id), ['c']); return server.answer(plan) })
  await a.db.expenses.put(expense('d'))
  await assert.rejects(a.sync('me', async () => { throw Object.assign(new Error('invalid'), { status: 422 }) }))
  await a.sync()
  assert.deepEqual(server.plans.at(-1), { cursor: '', sent: ['a', 'b', 'c', 'd'] })
})

test('records lost on either side come back', async (t) => {
  const server = new FakeServer()
  const a = await device(t, server)
  await a.db.expenses.bulkPut([expense('a'), expense('b')])
  await a.sync()
  await a.db.expenses.clear()
  await a.sync()
  assert.equal(server.plans.at(-1)!.cursor, '')
  assert.equal(await a.db.expenses.count(), 2)

  // The server went back to a backup that never had "b".
  server.rows.delete('expenses/b')
  server.epoch = 'e2'
  assert.equal((await a.sync())?.unsent, true)
  assert.equal((await a.sync())?.unsent, false)
  assert.ok(server.rows.has('expenses/b'))
})

test('everything is compared once a day, after switching owners, and with an older server', async (t) => {
  const server = new FakeServer()
  const a = await device(t, server)
  await a.db.expenses.put(expense('a'))
  await a.sync()
  const local = await readSyncSnapshot(a.db)
  assert.notEqual((await planSync(a.progress, 'me', local)).cursor, '')
  assert.equal((await planSync(a.progress, 'me', local, Date.now() + FULL_COMPARE_INTERVAL_MS + 1)).cursor, '')
  assert.equal((await planSync(a.progress, 'me', local, 0)).cursor, '') // the device clock went back
  const other = await planSync(a.progress, 'someone-else', local)
  assert.deepEqual([other.cursor, other.changes.expenses.length], ['', 1])

  server.knowsCursors = false
  const b = await device(t, server)
  await b.db.expenses.put(expense('b'))
  assert.equal((await b.sync())?.unsent, false)
  await b.sync()
  assert.deepEqual(server.plans.at(-1), { cursor: '', sent: [] })
  assert.equal(await b.db.expenses.count(), 2)
})

test('devices converge after random edits, offline periods and clock errors', async (t) => {
  let seed = 7
  const random = (limit: number) => { seed = (seed * 48271) % 2147483647; return seed % limit }
  const server = new FakeServer()
  const devices = [await device(t, server), await device(t, server), await device(t, server)]
  for (let step = 0; step < 150; step++) {
    const target = devices[random(3)]
    if (random(3)) await target.db.expenses.put({ ...expense(`e${random(12)}`, 1 + random(200), random(1000)), deleted: random(5) === 0 })
    else await target.sync()
  }
  for (let round = 0; round < 2; round++) for (const target of devices) await target.sync()
  const views = await Promise.all(devices.map((target) => target.db.expenses.orderBy('id').toArray()))
  assert.ok(views[0].length > 5)
  assert.deepEqual(views[1], views[0])
  assert.deepEqual(views[2], views[0])
  assert.deepEqual([...server.rows.values()].map(({ row }) => row).sort((x, y) => x.id < y.id ? -1 : 1), views[0])
})
