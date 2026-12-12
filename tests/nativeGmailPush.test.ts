import assert from 'node:assert/strict'
import test from 'node:test'
import { createGmailPushClient } from '../src/native/gmailPush.ts'
import type { GmailPushBridge, GmailPushState } from '../src/native/runtime.ts'

const account = { uid: 'ownerA', token: 'cookie' }
const deviceId = 'device-A-000000000000'
const registrationId = 'registered-A-000000000000'
const eligible = { configured: true, allowed: true, connected: true, discoveryEnabled: true, registered: true, registrationId }

function fixture(enabled = false) {
  const state: GmailPushState = { configured: true, permissionGranted: true, enabled,
    deviceId: enabled ? deviceId : '', registrationId: enabled ? registrationId : '', needsRefresh: enabled }
  const device: GmailPushBridge = {
    async getGmailPushStatus({ owner }) { assert.equal(owner, account.uid); return { ...state } },
    async prepareGmailPush({ owner }) {
      assert.equal(owner, account.uid)
      return { deviceId, token: 'mock-token', registrationId: state.registrationId }
    },
    async confirmGmailPush(binding) {
      assert.deepEqual(binding, { owner: account.uid, deviceId, token: 'mock-token', registrationId })
      Object.assign(state, { enabled: true, needsRefresh: false, deviceId, registrationId })
    },
    async clearGmailPush(options) {
      assert.deepEqual(options, { owner: account.uid, deviceId })
      Object.assign(state, { enabled: false, needsRefresh: false, deviceId: '', registrationId: '' })
    },
  }
  return { state, client: createGmailPushClient(device) }
}

test('an opted-out device never enrolls on startup or a token refresh; enrollment requires Gmail discovery', async (t) => {
  const { client, state } = fixture()
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ...eligible, discoveryEnabled: false }))
  await client.refresh(account)
  await client.refresh(account, true)
  assert.equal(fetch.mock.callCount(), 0)
  await assert.rejects(client.enable(account), /AI明細検出/)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(state.enabled, false)
})

test('explicit consent creates a binding; token rotation renews only that server registration', async (t) => {
  const { client, state } = fixture()
  const writes: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    if (options.method === 'GET') {
      assert.equal(path, '/integrations/native-push/status?expectedUid=ownerA' + (writes.length ? '&deviceId=' + deviceId : ''))
      return Response.json(eligible)
    }
    assert.equal(path, '/integrations/native-push/subscription')
    assert.equal(options.method, 'PUT')
    assert.equal(new Headers(options.headers).has('Authorization'), false)
    writes.push(JSON.parse(options.body as string))
    return Response.json({ ok: true, registrationId })
  })
  await client.enable(account)
  assert.equal(state.enabled, true)
  state.needsRefresh = true
  await client.refresh(account)
  const initial = { expectedUid: account.uid, deviceId, token: 'mock-token' }
  assert.deepEqual(writes, [initial, { ...initial, expectedRegistrationId: registrationId }])
})

test('a stale registration is cleared and never silently recreated; a server outage preserves consent', async (t) => {
  const { client, state } = fixture(true)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 503 }))
  await assert.rejects(client.refresh(account))
  assert.equal(state.enabled, true)
  fetch.mock.mockImplementation(async () => Response.json({ ...eligible, registrationId: 'replacement' }))
  const result = await client.refresh(account)
  assert.equal(result.enabled, false)
  assert.equal(fetch.mock.callCount(), 2)
})

test('stop suppresses notifications on the device before attempting remote removal, including offline', async (t) => {
  const { client, state } = fixture(true)
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(state.enabled, false)
    assert.equal(url, '/integrations/native-push/subscription/' + deviceId + '?expectedUid=ownerA')
    assert.equal(options.method, 'DELETE')
    throw new TypeError('offline')
  })
  await assert.rejects(client.disable(account), /この端末での通知は停止しました/)
  assert.equal(state.enabled, false)
})
