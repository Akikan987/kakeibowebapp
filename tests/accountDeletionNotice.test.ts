import assert from 'node:assert/strict'
import test from 'node:test'
import { apiDeleteAccount } from '../src/api.ts'
import { needsGmailRevocationNotice, rememberAccountDeletion, setGmailRevocationNotice } from '../src/accountDeletionNotice.ts'

test('only an explicitly unconfirmed Gmail revocation sets a dismissible tab flag after successful deletion', async t => {
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } })
  for (const [result, expected] of [
    [{ gmailRevoked: false }, true], [{ gmailRevoked: true }, false], [{ gmailRevoked: null }, false],
    [{}, false],
  ] as const) {
    const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, ...result }))
    const response = await apiDeleteAccount('cookie', 'example')
    assert.equal(response.ok, true)
    rememberAccountDeletion(response)
    assert.equal(needsGmailRevocationNotice(), expected)
    if (expected) assert.deepEqual([...values.values()], ['1'])
    request.mock.restore()
  }
  setGmailRevocationNotice(true)
  setGmailRevocationNotice(false)
  assert.equal(values.size, 0)
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('storage unavailable') } })
  assert.doesNotThrow(() => setGmailRevocationNotice(true))
  assert.equal(needsGmailRevocationNotice(), false)
})
