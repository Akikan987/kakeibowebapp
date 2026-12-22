import { useEffect, useState } from 'react'
import { IonButton, IonSpinner } from '@ionic/react'
import { Box, Stack, Typography } from '@mui/material'
import { ApiError, apiSocialConnections, apiSocialProviders, apiSocialStart, apiSocialUnlink, type SocialProvider, type SocialProviderId } from '../api'
import { AuthInput, AuthNotice } from './AuthUi'
import { Modal } from './ui'
import { isAndroidNative } from '../native/notifications'
import { isHybridNative } from '../native/runtime'
import { beginNativeLogin, openAccountInBrowser } from '../native/auth'

export const socialLabels: Record<SocialProviderId, string> = { google: 'Google', line: 'LINE', kakao: 'KakaoTalk', x: 'X', tomokabu: 'トモカブ' }
export const socialError = (error: unknown) => {
  if (error instanceof ApiError) {
    if (error.status === 404) return '外部ログインは準備中です。通常のログインをご利用ください。'
    if (error.status === 429) return '試行回数が多すぎます。しばらく待ってからお試しください。'
    if (/already used/.test(error.detail)) return 'この登録情報は既に使われています。登録済みの場合は、通常ログイン後に設定から連携してください。'
    if (error.detail === 'invalid email') return 'メールアドレスの形式を確認してください。'
    return error.detail
  }
  return '接続できませんでした。もう一度お試しください。'
}

export function SocialLogin({ token, disabled = false, onBusyChange }: { token?: string; disabled?: boolean; onBusyChange?: (busy: boolean) => void }) {
  const native = isAndroidNative()
  const [providers, setProviders] = useState<SocialProvider[]>([])
  const [linked, setLinked] = useState<SocialProviderId[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selection, setSelection] = useState<SocialProviderId | null>(null)
  const [password, setPassword] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void Promise.all([apiSocialProviders(), token ? apiSocialConnections(token) : Promise.resolve({ linked: [] })])
      .then(([available, connections]) => { if (active) { setProviders(available.providers); setLinked(connections.linked) } })
      .catch((err: unknown) => { if (active) setError(socialError(err)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token, attempt])

  const start = async (provider: SocialProviderId) => {
    if (native) { setError('Androidアプリ版ではメール・パスワードでログインしてください。Google／LINEログインはブラウザー版で利用できます。'); return }
    setBusy(true)
    onBusyChange?.(true)
    setError('')
    setNotice('')
    try {
      const { url } = await apiSocialStart(provider, token, password)
      window.location.assign(url)
    } catch (err) { setError(socialError(err)); setBusy(false); onBusyChange?.(false) }
  }
  const submit = async () => {
    if (!selection || !token) return
    if (!linked.includes(selection)) { await start(selection); return }
    setBusy(true)
    setError('')
    try {
      await apiSocialUnlink(selection, token, password)
      setLinked((prev) => prev.filter((id) => id !== selection))
      setSelection(null)
      setPassword('')
      setNotice('連携を解除し、ほかの端末からログアウトしました。')
    } catch (err) { setError(socialError(err)) } finally { setBusy(false) }
  }
  if (isHybridNative()) return <Stack spacing={1.5}>
    <Typography variant="subtitle2">{token ? 'アカウントの外部連携' : '外部サービスでログイン'}</Typography>
    <IonButton className="auth-button" expand="block" disabled={disabled || busy} fill="outline" onClick={() => {
      setBusy(true); setError('')
      void (token ? openAccountInBrowser() : beginNativeLogin()).catch((err) => setError(err instanceof Error ? err.message : '認証を開始できませんでした')).finally(() => setBusy(false))
    }}>{token ? 'ブラウザーで連携を管理' : 'ブラウザーでログインしてアプリへ戻る'}</IonButton>
    <Typography variant="caption">システムブラウザーでいつもの方法を選び、表示されたアカウントを確認してアプリへのログインを許可してください。連携管理ではブラウザー側も同じアカウントか確認してください。</Typography>
    {!token && <IonButton className="auth-button" fill="clear" onClick={() => window.dispatchEvent(new Event('kakeibo:native-complete'))}>ブラウザーで許可済み：ログインを確認</IonButton>}
    {error && <AuthNotice kind="danger">{error}</AuthNotice>}
  </Stack>
  const visibleProviders = providers.filter((provider) => provider.enabled || linked.includes(provider.id))
  return <Stack spacing={1.5}>
    <Typography variant="subtitle2">{token ? '外部サービスとの連携' : '外部サービスで続ける'}</Typography>
    {loading ? <Box role="status" aria-label="ログイン方法を読み込み中" sx={{ textAlign: 'center', p: 2 }}><IonSpinner aria-hidden="true" /></Box> : visibleProviders.length > 0 &&
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
        {visibleProviders.map((provider) => <IonButton key={provider.id} className="auth-button auth-provider-button" fill="outline" style={provider.id === 'tomokabu' && !token ? { gridColumn: '1 / -1' } : undefined}
          disabled={busy || disabled || (native && !linked.includes(provider.id))}
          onClick={() => { if (token) { setSelection(provider.id); setPassword(''); setError('') } else void start(provider.id) }}>
          <Stack spacing={0.25}><span>{provider.id === 'tomokabu' && !token ? 'トモカブでログイン' : provider.name}</span><Typography variant="caption" color="text.secondary">
            {linked.includes(provider.id) ? '連携済み・解除' : token ? '連携する' : 'ログイン / 登録'}
          </Typography></Stack>
        </IonButton>)}
      </Box>}
    {native && <AuthNotice kind="info">Androidアプリ版はメール・パスワードでログインしてください。Google／LINEはブラウザー版で利用できます。ブラウザー版とはログイン状態が別です。</AuthNotice>}
    {!loading && providers.length > 0 && providers.every((p) => !p.enabled) && <Typography variant="caption" color="text.secondary">外部ログインは設定準備中です。メールでのログイン・登録は利用できます。</Typography>}
    <Typography variant="caption" color="text.secondary">{token ? '連携先は各サービス1アカウントです。解除時は、この端末以外のログインも無効になります。' : '登録済みの方は、いつもの方法でログインして「設定」から連携してください。同じメールでも自動統合しません。'}</Typography>
    {error && !selection && <AuthNotice kind="danger" action={!providers.length && !loading ? <IonButton className="auth-button" fill="clear" onClick={() => setAttempt((v) => v + 1)}>再試行</IonButton> : undefined}>{error}</AuthNotice>}
    {notice && <AuthNotice kind="success">{notice}</AuthNotice>}
    {selection && <Modal title={`${socialLabels[selection]}${linked.includes(selection) ? 'の連携を解除' : 'と連携'}`} dismissible={!busy} onClose={() => { if (!busy) setSelection(null) }}>
      <form onSubmit={(event) => { event.preventDefault(); if (!busy) void submit() }}><Stack spacing={2}>
        <Typography variant="body2">家計簿の現在のパスワードを入力してください。{!linked.includes(selection) && '続けると外部サービスの認証画面が開きます。'}</Typography>
        <AuthInput label="現在のパスワード" name="password" type="password" required autocomplete="current-password" value={password} onValueChange={setPassword} />
        {error && <AuthNotice kind="danger">{error}</AuthNotice>}
        <IonButton className="auth-button" type="submit" expand="block" disabled={busy || !password}>{busy ? '処理中…' : linked.includes(selection) ? '連携を解除する' : '認証へ進む'}</IonButton>
      </Stack></form>
    </Modal>}
  </Stack>
}
