import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, apiDeleteAccount, apiLogout, apiLogoutAll } from '../src/api.ts'
import { dismissLogoutNotice, getLogoutNotice, lockAndRevoke, type LogoutScope } from '../src/logoutStatus.ts'

test('the displayed account UID accompanies revocation and deletion requests', async t => {
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new Headers(init.headers).get('X-Kakeibo-Expected-Uid'), 'shown-account')
    paths.push(String(url))
    return Response.json({ ok: true })
  })
  await apiLogout('cookie', 'shown-account')
  await apiLogoutAll('cookie', 'shown-account')
  await apiDeleteAccount('cookie', 'example', 'shown-account')
  assert.deepEqual(paths, ['/auth/logout', '/auth/logout-all', '/auth/account'])
})

test('logout locks immediately and records only a non-identifying warning when revocation cannot be confirmed', async () => {
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } })
  let locked = false, calls = 0
  let done!: (result: { ok: boolean }) => void
  const attempt = lockAndRevoke('this-device', () => {
    calls++
    return new Promise(resolve => { done = resolve })
  }, () => { locked = true }, 5)
  assert.equal(locked, true)
  assert.deepEqual([...values.values()], ['this-device'])
  await attempt
  done({ ok: true })
  await Promise.resolve()
  assert.equal(calls, 1)
  assert.equal(getLogoutNotice(), 'this-device')
  for (const [scope, result, expected] of [
    ['this-device', new ApiError(401, 'expired'), null], ['all-devices', new ApiError(401, 'expired'), 'all-devices'],
    ['all-devices', new Error('offline'), 'all-devices'], ['all-devices', { ok: true }, null],
    ['this-device', { ok: false }, 'this-device'],
  ] as [LogoutScope, Error | { ok: boolean }, LogoutScope | null][]) {
    await lockAndRevoke(scope, async () => { if (result instanceof Error) throw result; return result }, () => {})
    assert.equal(getLogoutNotice(), expected)
  }
  dismissLogoutNotice()
  assert.equal(values.size, 0)
})
