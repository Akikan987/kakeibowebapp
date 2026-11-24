import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { verifyLedgerRelease } from '../scripts/verify-ledger-release.mjs'

test('scoped release and recovery refuse legacy, missing, malformed, and lower ledger formats', async () => {
  const current = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  const old = '<html><head></head></html>'
  assert.equal(verifyLedgerRelease(old, current), 2)
  assert.equal(verifyLedgerRelease(current, current), 2)
  assert.throws(() => verifyLedgerRelease(current, old))
  assert.throws(() => verifyLedgerRelease(old, old))
  assert.throws(() => verifyLedgerRelease(current, current.replace('kakeibo-ledger-format" content="2', 'kakeibo-ledger-format" content="?')))
  assert.throws(() => verifyLedgerRelease(current.replace('kakeibo-ledger-format" content="2', 'kakeibo-ledger-format" content="3'), current))
})
