import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { KakeiboDB } from '../src/db.ts'
import { LedgerDirectory, ledgerSetting } from '../src/ledgerDirectory.ts'
import type { Expense } from '../src/types.ts'

function storage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries))
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value) }
}
const entry = (id: string, deleted = false): Expense => ({
  id, updatedAt: 5, amountYen: 10, deleted, title: id, category: '', source: 'manual',
  type: 'expense', paymentMethodId: '', cashAccountId: '', purchasedAtMillis: 1,
})
const directory = () => new LedgerDirectory('ledger-test-' + crypto.randomUUID())

test('legacy rows and pending metadata stay with their recorded owner across logout, guest and another sign-in', async () => {
  const catalog = directory()
  const local = storage({ 'kakeibo.dataOwner': 'A', 'kakeibo.syncPending': '1', 'kakeibo.lastSync': '35' })
  const owned = new KakeiboDB('kakeibo')
  const handles = [owned]
  try {
    await owned.expenses.bulkPut([entry('unsynced'), entry('removed', true)])
    const [guest, b, a] = await Promise.all([catalog.resolve(null, local), catalog.resolve('B', local), catalog.resolve('A', local)])
    assert.equal(a.name, owned.name)
    assert.equal(local.getItem(ledgerSetting(a.name, 'syncPending')), '1')
    assert.equal(local.getItem(ledgerSetting(a.name, 'lastSync')), '35')
    for (const binding of [b, guest]) {
      const isolated = new KakeiboDB(binding.name)
      handles.push(isolated)
      assert.equal(await isolated.expenses.count(), 0)
      assert.equal(local.getItem(ledgerSetting(binding.name, 'syncPending')), null)
      await isolated.expenses.add(entry(binding.scope))
    }
    local.setItem('kakeibo.dataOwner', 'B')
    assert.equal((await catalog.resolve('B', local)).name, b.name)
    assert.deepEqual(await owned.expenses.toArray(), [entry('removed', true), entry('unsynced')])
  } finally { for (const handle of handles) await handle.delete(); await catalog.delete() }
})

test('unknown ownerless records are quarantined while genuine legacy guest data is recognized', async () => {
  for (const [local, recognized] of [
    [storage(), false], [storage({ 'kakeibo.account': 'unreadable', 'kakeibo.offline': '1' }), false],
    [storage({ 'kakeibo.offline': '1' }), true],
  ] as const) {
    const catalog = directory()
    try {
      assert.equal((await catalog.resolve(null, local)).name === 'kakeibo', recognized)
      assert.notEqual((await catalog.resolve('new-user', local)).name, 'kakeibo')
    } finally { await catalog.delete() }
  }
})

test('guest transfer freezes stale writers, retries a failed copy, and never exposes owner rows to a new guest', async () => {
  const catalog = directory()
  const local = storage()
  const oldGuest = await catalog.resolve(null, local)
  const account = await catalog.resolve('owner', local)
  const owner = new KakeiboDB(account.name)
  const source = new KakeiboDB(oldGuest.name, () => true)
  let fresh: KakeiboDB | undefined
  try {
    await source.expenses.bulkPut([entry('from-guest'), entry('deleted', true)])
    await owner.expenses.add(entry('owner-only'))
    await catalog.claimGuest(oldGuest, 'owner', true, local)
    await assert.rejects(catalog.claimGuest(oldGuest, 'other', true, local))
    const fail = () => { throw new Error('out of space') }
    owner.expenses.hook('creating', fail)
    await assert.rejects(catalog.finishTransfers(owner), /out of space/)
    assert.equal(await source.expenses.count(), 2)
    assert.equal(await owner.expenses.count(), 1)
    assert.equal(await owner.ledgerImports.count(), 0)
    await assert.rejects(source.expenses.put(entry('late edit')), /切り替わりました/)
    owner.expenses.hook('creating').unsubscribe(fail)
    await catalog.finishTransfers(owner)
    assert.deepEqual(await owner.expenses.toArray(), [entry('deleted', true), entry('from-guest'), entry('owner-only')])
    await catalog.finishTransfers(owner)
    assert.equal(await owner.ledgerImports.count(), 1)
    assert.equal(await source.expenses.count(), 0)
    await assert.rejects(source.expenses.put(entry('stale tab')), /切り替わりました/)
    fresh = new KakeiboDB((await catalog.resolve(null, local)).name)
    assert.equal(await fresh.expenses.count(), 0)
  } finally { await fresh?.delete(); await source.delete(); await owner.delete(); await catalog.delete() }
})

test('after account switch the old page rejects writes even if a callback resumes later', async () => {
  let active = true
  const stale = new KakeiboDB('stale-' + crypto.randomUUID(), () => active)
  try {
    await stale.expenses.add(entry('old'))
    active = false
    await assert.rejects(stale.expenses.clear(), /切り替わりました/)
    await assert.rejects(stale.expenses.put(entry('new')), /切り替わりました/)
    assert.equal(await stale.expenses.count(), 1)
  } finally { await stale.delete() }
})
