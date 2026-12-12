import { useEffect, useState } from 'react'
import { Alert, Button, Stack, Typography } from '@mui/material'
import { LocalNotifications } from '@capacitor/local-notifications'
import { ApiError } from '../api'
import type { Account } from '../types'
import { gmailPush } from '../native/gmailPush'
import { KakeiboDevice, type GmailPushState } from '../native/runtime'

export function AndroidGmailPush({ account, eligible }: { account: Account; eligible: boolean }) {
  const [local, setLocal] = useState<GmailPushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const read = async () => {
      const state = await KakeiboDevice.getGmailPushStatus({ owner: account.uid })
      if (active) setLocal(state)
    }
    const refreshLocal = () => { void read().catch(() => { if (active) setError('端末の通知設定を取得できませんでした。') }) }
    refreshLocal()
    void gmailPush.refresh(account, true).then((state) => { if (active) setLocal(state) }).catch(() => {
      if (active) setError('サーバーの登録状態を確認できませんでした。通信を確認してください。')
    })
    window.addEventListener('kakeibo:gmail-push-state', refreshLocal)
    return () => { active = false; window.removeEventListener('kakeibo:gmail-push-state', refreshLocal) }
  }, [account.uid, account.token, eligible])

  const update = async (enable: boolean) => {
    setBusy(true); setError('')
    try {
      if (enable) {
        if ((await LocalNotifications.requestPermissions()).display !== 'granted') throw new Error('Androidの設定で「家計簿 Native」の通知を許可してください。')
        await gmailPush.enable(account)
      } else await gmailPush.disable(account)
    } catch (err) {
      setError(err instanceof ApiError ? 'サーバーに通知を登録できませんでした。Gmailの接続状態を確認して再試行してください。'
        : err instanceof Error ? err.message : '通知設定を更新できませんでした。')
    } finally {
      await KakeiboDevice.getGmailPushStatus({ owner: account.uid }).then(setLocal).catch(() => undefined)
      setBusy(false)
    }
  }
  return <Stack spacing={1}>
    <Typography variant="subtitle2">この端末へのGmail候補通知</Typography>
    <Typography variant="caption" color="text.secondary">明細候補が届いたときに通知します。金額や店名は表示しません。</Typography>
    {local && (!local.configured ? <Typography variant="body2">このビルドはFirebaseの設定待ちです。</Typography> : <>
      {local.enabled && <Typography variant="body2">{local.permissionGranted ? 'この端末の通知はオンです。' : 'Androidの設定でこの通知がブロックされています。'}</Typography>}
      {(!local.enabled || !local.permissionGranted) && <Button variant="outlined" disabled={busy || !eligible} onClick={() => void update(true)}>この端末の通知を有効にする</Button>}
      {!eligible && <Typography variant="caption" color="text.secondary">Gmailを接続し、自動確認とAI明細検出を有効にすると登録できます。</Typography>}
      {local.deviceId && <Button disabled={busy} onClick={() => void update(false)}>{local.enabled ? 'この端末への通知を停止' : '途中の通知登録を取り消す'}</Button>}
    </>)}
    {error && <Alert severity="warning">{error}</Alert>}
  </Stack>
}
