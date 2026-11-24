import assert from 'node:assert/strict'
import test from 'node:test'
import { canOpenLocalLedger } from '../src/localLedgerAccess.ts'

test('a recorded ledger owner bars guest access after logout, including a saved offline session', () => {
  const owner = { uid: 'owner', token: 'cookie' }
  assert.equal(canOpenLocalLedger(owner.uid, null), false)
  assert.equal(canOpenLocalLedger(owner.uid, { uid: 'another', token: 'cookie' }), false)
  assert.equal(canOpenLocalLedger(owner.uid, { ...owner, token: '' }), false)
  assert.equal(canOpenLocalLedger(owner.uid, owner), true)
  assert.equal(canOpenLocalLedger(null, null), true)
  assert.equal(canOpenLocalLedger(null, owner), true)
})
