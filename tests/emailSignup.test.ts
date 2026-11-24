import assert from 'node:assert/strict'
import test from 'node:test'
import { apiLogin, apiRegister } from '../src/api.ts'

test('new registration sends no phone field and existing phone login keeps its identifier intact', async t => {
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body)
    if (url === '/auth/register') {
      assert.deepEqual(body, { email: 'fixture@example.invalid', nickname: 'fixture', password: 'example' })
      return Response.json({ status: 'verification_required', verification_id: 'fixture' })
    }
    assert.equal(url, '/auth/login')
    assert.equal(body.identifier, '09000000000')
    return Response.json({ uid: 'A', token: 'cookie', nickname: 'fixture', email: 'fixture@example.invalid', phone: body.identifier })
  })
  assert.equal((await apiRegister('fixture@example.invalid', 'fixture', 'example')).status, 'verification_required')
  assert.equal((await apiLogin('09000000000', 'example')).phone, '09000000000')
})
