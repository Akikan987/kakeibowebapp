import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_CASH_METHOD_ID as CASH, DEFAULT_OTHER_METHOD_ID as OTHER, KakeiboDB,
  releaseUntouchedDefaultMethods, seedPaymentMethodsIfEmpty,
} from '../src/db.ts'
import { applySyncChanges, readSyncSnapshot } from '../src/sync/local.ts'

const withDb = async (run: (db: KakeiboDB) => Promise<void>) => {
  const db = new KakeiboDB(`default-methods-${crypto.randomUUID()}`)
  try { await run(db) } finally { await db.delete() }
}

test('新しい端末の初期値は、別の端末で変えた現金の名前と口座を上書きしない', () => withDb(async (db) => {
  await seedPaymentMethodsIfEmpty(db)
  const seeded = (await db.paymentMethods.get(CASH))!
  assert.ok(seeded.updatedAt > 0) // サーバーは時刻0の行を返さない
  const edited = { ...seeded, name: '財布', cashAccountId: 'wallet', updatedAt: 10 }
  await applySyncChanges({ ...await readSyncSnapshot(db), paymentMethods: [edited] }, db)
  assert.deepEqual(await db.paymentMethods.get(CASH), edited)
}))

test('以前の版が作った未編集の初期値だけを古い時刻へ直す', () => withDb(async (db) => {
  await seedPaymentMethodsIfEmpty(db)
  await db.paymentMethods.update(CASH, { updatedAt: 5000 })
  await db.paymentMethods.update(OTHER, { updatedAt: 5000, cashAccountId: 'wallet' })
  await releaseUntouchedDefaultMethods(db)
  assert.equal((await db.paymentMethods.get(CASH))?.updatedAt, 1)
  assert.equal((await db.paymentMethods.get(OTHER))?.updatedAt, 5000)
}))

test('決済方法がすべて削除済みなら、削除より新しい時刻で戻す', () => withDb(async (db) => {
  await seedPaymentMethodsIfEmpty(db)
  const deletedAt = Date.now() + 100_000
  await db.paymentMethods.toCollection().modify({ deleted: true, updatedAt: deletedAt })
  await seedPaymentMethodsIfEmpty(db)
  const restored = (await db.paymentMethods.get(CASH))!
  assert.equal(restored.deleted, false)
  assert.ok(restored.updatedAt > deletedAt)
}))
