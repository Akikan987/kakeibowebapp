import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ApiError, apiDeleteAccount, apiRequestEmailChange, identityProblem } from '../src/api.ts'

test('email change and account deletion send the second factor', async (t) => {
  const bodies: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)))
    return Response.json({ ok: true })
  })
  await apiRequestEmailChange('cookie', 'new@example.com', 'example', '123456')
  await apiDeleteAccount('cookie', 'example', 'uid', '123456')
  await apiDeleteAccount('cookie', 'example', 'uid')
  assert.deepEqual(bodies, [
    { new_email: 'new@example.com', current_password: 'example', code: '123456' },
    { current_password: 'example', code: '123456' },
    { current_password: 'example', code: '' },
  ])
})

test('a wrong code is not reported as a wrong password', () => {
  const wrongCode = '認証コードが違うか、既に使われています。次のコードでお試しください。'
  assert.equal(identityProblem(new ApiError(401, 'invalid credentials')), '現在のパスワードが違います')
  assert.equal(identityProblem(new ApiError(401, wrongCode)), wrongCode)
  assert.match(identityProblem(new ApiError(403, '2段階認証のコードが必要です。')) ?? '', /2段階認証/)
  assert.equal(identityProblem(new ApiError(401, 'invalid token')), null)
  assert.equal(identityProblem(new ApiError(503, '認証')), null)
  assert.equal(identityProblem(new TypeError('Failed to fetch')), null)
})

test('the API description is neither proxied nor answered with the app shell', () => {
  const config = readFileSync(new URL('../nginx.conf', import.meta.url), 'utf8')
  const proxied = config.match(/location ~ (\S+) \{\s+include[^}]*proxy_pass/)?.[1] ?? ''
  assert.match('/sync', new RegExp(proxied))
  for (const path of ['/docs', '/redoc', '/openapi.json']) assert.doesNotMatch(path, new RegExp(proxied))
  assert.match(config, /location ~ \^\/\(docs\|redoc\|openapi\\\.json\)\(\/\|\$\) \{[^}]*return 404;/)
})
