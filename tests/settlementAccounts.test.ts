import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { apiSync } from '../src/api.ts'
import { KakeiboDB } from '../src/db.ts'
import { memberBalances } from '../src/domain/ledger.ts'
import { buildAccountForecast } from '../src/domain/accountForecast.ts'
import { previewBackup, requireCompatibleReplacement } from '../src/finance/backup.ts'
import { accountLedger } from '../src/finance/ledger.ts'
import { saveCashAccount, saveSettlement } from '../src/finance/persistence.ts'
import { validateFinance } from '../src/finance/validation.ts'
import { readSyncSnapshot, applySyncChanges } from '../src/sync/local.ts'
import type { CashAccount, Settlement } from '../src/types.ts'

const base = { updatedAt: 10, deleted: false }
const start = new Date(2024, 6, 1, 9).getTime()
const bank: CashAccount = { ...base, id: 'bank', name: '普通預金', kind: 'bank', openingBalanceYen: 10000, openedAtMillis: start }
const member = { ...base, id: 'me1', name: 'A', linkedUid: '' }
const payment: Settlement = { ...base, id: 'pay', memberId: member.id, cashAccountId: bank.id, amountYen: 240, dateMillis: start + 5 }
async function fixture(run: (db: KakeiboDB) => Promise<void>) {
  const db = new KakeiboDB('settlement-' + crypto.randomUUID())
  try {
    await db.cashAccounts.put(bank)
    await db.members.put(member)
    await run(db)
  } finally { await db.delete() }
}

test('割り勘の受取は残高と見通しに1回だけ加算し、収入にしない。記録の取消で元に戻る', () => fixture(async db => {
  await saveSettlement(payment, db)
  await saveSettlement({ ...payment, id: 'unassigned', cashAccountId: undefined }, db)
  const snapshot = await readSyncSnapshot(db)
  validateFinance(snapshot)
  const ledger = accountLedger(bank, [], [], [], [], [], start + 5, snapshot.settlements)
  assert.equal(ledger.balance, 10240)
  assert.equal(ledger.entries.length, 1)
  assert.equal(accountLedger(bank, [], [], [], [], [], start, snapshot.settlements).balance, 10000)
  assert.equal(buildAccountForecast({ ...snapshot, cardWithdrawals: [] }, start, 2024, 6).accounts[0].endBalance, 10240)
  assert.equal(snapshot.expenses.length, 0)
  assert.equal(memberBalances([member], [], snapshot.settlements)[0].settled, 480)
  await assert.rejects(saveCashAccount({ ...bank, deleted: true }, db))
  await assert.rejects(saveCashAccount({ ...bank, openedAtMillis: start + 6 }, db))
  await assert.rejects(saveSettlement({ ...payment, updatedAt: 1, deleted: true }, db))
  await saveSettlement({ ...payment, deleted: true }, db)
  assert.equal(accountLedger(bank, [], [], [], [], [], start + 5, await db.settlements.toArray()).balance, 10000)
  await saveCashAccount({ ...bank, deleted: true }, db)
}))

test('口座開始前や未来の受取、削除済みのメンバー、不正な金額・古い参照を拒否する', () => fixture(async db => {
  for (const patch of [{ dateMillis: start - 1 }, { dateMillis: Date.now() + 86400000 }, { cashAccountId: 'deleted' }, { amountYen: 0 }, { amountYen: 1.2 }, { memberId: 'missing' }]) {
    await assert.rejects(saveSettlement({ ...payment, ...patch }, db))
  }
  await db.members.put({ ...member, deleted: true })
  await assert.rejects(saveSettlement(payment, db))
  const snapshot = await readSyncSnapshot(db)
  assert.equal(snapshot.settlements.length, 0)
  for (const patch of [{ dateMillis: start - 1 }, { cashAccountId: 'unknown' }, { amountYen: -1 }]) {
    assert.throws(() => validateFinance({ ...snapshot, settlements: [{ ...payment, ...patch }] }))
  }
}))

test('旧APIへ口座付きの清算を送らない。対応APIで別端末の受取口座を復元できる', async t => fixture(async db => {
  await saveSettlement(payment, db)
  const snapshot = await readSyncSnapshot(db)
  const requests: Array<{ changes: Record<string, unknown[]>; expected_uid: string }> = []
  let supported = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/sync')
    const request = JSON.parse(init.body)
    requests.push(request)
    assert.equal(request.expected_uid, 'owner')
    return Response.json({ server_time: 12, changes: request.changes, ...(supported ? { settlement_accounts_version: 1 } : {}) })
  })
  await assert.rejects(apiSync('fixture', 0, snapshot, 'owner'), /受取口座/)
  assert.deepEqual(requests.map(call => call.changes), [{}])
  supported = true
  const synced = await apiSync('fixture', 0, snapshot, 'owner')
  assert.equal(synced.settlementAccountsSupported, true)
  assert.equal(requests.length, 3)
  assert.deepEqual(requests[1].changes, {})
  assert.equal(synced.changes.settlements[0].cashAccountId, 'bank')
  await fixture(async other => {
    await applySyncChanges(synced.changes, other)
    assert.deepEqual(await other.settlements.get(payment.id), payment)
  })
  await apiSync('fixture', 0, snapshot, 'owner', true)
  assert.equal(requests.length, 4)
  supported = false
  await assert.rejects(apiSync('fixture', 0, snapshot, 'owner', true), /受取口座/)
  assert.deepEqual(await db.settlements.get(payment.id), payment)
}))

test('旧形式の明細と現行のバックアップを読み込み、口座を失う旧版での全置換を止める', () => fixture(async db => {
  await saveSettlement(payment, db)
  const snapshot = await readSyncSnapshot(db)
  const expense = { id: 'one', amountYen: 300 }
  const complete = { app: 'kakeibo', ...snapshot, expenses: [expense] }
  const current = previewBackup('\uFEFF' + JSON.stringify({ ...complete, version: 7 }), true)
  assert.deepEqual(current.rows.settlements, [payment])
  requireCompatibleReplacement(current, snapshot)
  const old = JSON.stringify({ ...complete, settlements: [{ ...payment, cashAccountId: undefined }], version: 6 })
  assert.throws(() => requireCompatibleReplacement(previewBackup(old, true), snapshot), /受取口座/)
  requireCompatibleReplacement(previewBackup(old, false), snapshot)
  const legacy = previewBackup(JSON.stringify([expense]), false)
  assert.equal(legacy.full, false)
  assert.deepEqual(legacy.rows.expenses, [expense])
}))

test('壊れたファイル・重複ID・別アプリのJSON・新しすぎる形式・空の全置換はプレビュー前に拒否する', () => {
  const entry = { id: 'a', amountYen: 1 }
  for (const payload of ['{', '{}', '[]', 'null', '[{}]', '[null]', '[{"amountYen":"a"}]',
    JSON.stringify([entry, entry]), JSON.stringify({ app: 'unknown', expenses: [entry] }),
    JSON.stringify({ version: 8, expenses: [entry] }), JSON.stringify({ version: 7, expenses: [entry] }),
  ]) assert.throws(() => previewBackup(payload, true))
})
