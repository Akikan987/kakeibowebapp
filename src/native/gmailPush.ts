import { ApiError, nativePushStatus, registerNativePush, unregisterNativePush } from '../api.ts'
import type { Account } from '../types.ts'
import { KakeiboDevice, type GmailPushBridge, type GmailPushState } from './runtime.ts'

type Session = Pick<Account, 'uid' | 'token'>
const bindingId = /^[A-Za-z0-9_-]{16,128}$/u

export function createGmailPushClient(device: GmailPushBridge) {
  // A delayed token refresh must finish before the next enable/disable operation.
  let pending: Promise<void> = Promise.resolve()
  function serial<T>(operation: () => Promise<T>) {
    const result = pending.then(operation)
    pending = result.then(() => undefined, () => undefined)
    return result
  }

  async function register(account: Session, local: GmailPushState) {
    const owner = account.uid
    const prepared = await device.prepareGmailPush({ owner })
    if (!bindingId.test(prepared.deviceId) || !prepared.token ||
        (local.enabled && (prepared.deviceId !== local.deviceId || !local.registrationId ||
          prepared.registrationId !== local.registrationId))) throw new Error('通知の登録状態が変わりました。設定を開き直してください。')
    const result = await registerNativePush(account.token, {
      expectedUid: owner, deviceId: prepared.deviceId, token: prepared.token,
      ...(prepared.registrationId ? { expectedRegistrationId: prepared.registrationId } : {}),
    })
    if (result.ok !== true || !bindingId.test(result.registrationId)) throw new Error('通知の登録結果を確認できませんでした。')
    try {
      await device.confirmGmailPush({ owner, deviceId: prepared.deviceId, token: prepared.token, registrationId: result.registrationId })
    } catch (error) {
      // A new enrollment may have raced logout or a token rotation.
      if (!local.enabled) await unregisterNativePush(account.token, owner, prepared.deviceId).catch(() => undefined)
      throw error
    }
  }

  return {
    enable: (account: Session) => serial(async () => {
      const local = await device.getGmailPushStatus({ owner: account.uid })
      if (!local.configured || !local.permissionGranted) throw new Error('Androidの通知設定を確認してください。')
      const server = await nativePushStatus(account.token, account.uid, local.deviceId)
      if (!server.configured) throw new Error('サーバー側の通知設定が必要です。')
      if (!server.allowed || !server.connected || !server.discoveryEnabled) throw new Error('Gmailの接続と自動確認、AI明細検出の設定を確認してください。')
      await register(account, local)
    }),
    disable: (account: Session) => serial(async () => {
      const local = await device.getGmailPushStatus({ owner: account.uid })
      if (!local.deviceId) return
      await device.clearGmailPush({ owner: account.uid, deviceId: local.deviceId })
      try {
        const result = await unregisterNativePush(account.token, account.uid, local.deviceId)
        if (result.ok !== true) throw new Error()
      } catch {
        throw new Error('この端末での通知は停止しました。サーバー側の登録解除を確認できませんでした。')
      }
    }),
    refresh: (account: Session, verify = false) => serial(async () => {
      const owner = account.uid
      const local = await device.getGmailPushStatus({ owner })
      if (!local.enabled || !local.configured || !local.permissionGranted || (!verify && !local.needsRefresh)) return local
      try {
        const server = await nativePushStatus(account.token, owner, local.deviceId)
        if (!server.configured) return local
        if (!server.registered || server.registrationId !== local.registrationId || !server.allowed || !server.connected || !server.discoveryEnabled) {
          await device.clearGmailPush({ owner, deviceId: local.deviceId })
        } else if (local.needsRefresh) {
          await register(account, local)
        }
      } catch (error) {
        if (!(error instanceof ApiError) || ![401, 403, 409].includes(error.status)) throw error
        await device.clearGmailPush({ owner, deviceId: local.deviceId })
      }
      return device.getGmailPushStatus({ owner })
    }),
  }
}

export const gmailPush = createGmailPushClient(KakeiboDevice)
