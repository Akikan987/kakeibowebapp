import { useEffect, useRef, useState, type FormEvent } from 'react'
import { IonButton, IonCard, IonCardContent, IonSpinner } from '@ionic/react'
import { Box, Stack, Typography } from '@mui/material'
import {
  apiDisableTotp,
  apiEnableTotp,
  apiPasskeyOptions,
  apiRemovePasskey,
  apiSecurityStatus,
  apiTotpOptions,
  apiVerifyPasskey,
  type SecurityStatus,
} from '../api'
import { createPasskey, passkeyError, passkeysSupported } from '../passkeys'
import { AuthInput, AuthNotice, sixDigitCode } from './AuthUi'
import { Modal, SectionHeader } from './ui'

type Passkey = SecurityStatus['passkeys'][number]
type Action =
  | { kind: 'add-passkey' }
  | { kind: 'remove-passkey'; passkey: Passkey }
  | { kind: 'start-totp' }
  | { kind: 'disable-totp' }
  | { kind: 'verify-totp'; challenge: string; secret: string; qr: string }
  | { kind: 'recovery'; codes: string[] }

const actionTitles = {
  'add-passkey': 'パスキーを追加',
  'remove-passkey': 'パスキーを削除',
  'start-totp': '認証アプリを設定',
  'disable-totp': '2段階認証を解除',
  'verify-totp': '認証アプリのコードを確認',
  recovery: '復旧コードを保存',
}

export function AccountSecurity({ token }: { token: string }) {
  const [status, setStatus] = useState<SecurityStatus | null>(null)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [action, setAction] = useState<Action | null>(null)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const submitting = useRef(false)
  const supportsPasskeys = passkeysSupported()

  useEffect(() => {
    let active = true
    void apiSecurityStatus(token).then((response) => {
      if (active) setStatus(response)
    }).catch(() => {
      if (active) setLoadError('セキュリティ設定を取得できませんでした。')
    })
    return () => { active = false }
  }, [token, reload])

  function loadStatus() {
    setLoadError('')
    setReload((version) => version + 1)
  }

  function show(next: Action | null) {
    setPassword('')
    setCode('')
    setName('')
    setError('')
    setCopied(false)
    setAction(next)
  }

  const needsPassword = !!action && action.kind !== 'verify-totp' && action.kind !== 'recovery'
  const needsTotpCode = action?.kind === 'verify-totp'
  const needsVerification = action?.kind === 'disable-totp' || (status?.totp_enabled && (action?.kind === 'add-passkey' || action?.kind === 'remove-passkey'))
  const valid = (!needsPassword || password !== '')
    && (!needsTotpCode || /^[0-9]{6}$/.test(code.trim()))
    && (!needsVerification || code.trim() !== '')
    && (action?.kind !== 'add-passkey' || name.trim() !== '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!action || !valid || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const verification = code.trim() || undefined
      if (action.kind === 'add-passkey') {
        const { challenge, options } = await apiPasskeyOptions(token, password, verification)
        const credential = await createPasskey(options)
        await apiVerifyPasskey(token, challenge, credential, name.trim())
      } else if (action.kind === 'remove-passkey') {
        await apiRemovePasskey(token, action.passkey.id, password, verification)
      } else if (action.kind === 'start-totp') {
        const setup = await apiTotpOptions(token, password)
        show({ kind: 'verify-totp', challenge: setup.challenge, secret: setup.secret, qr: setup.qr_data_url })
        return
      } else if (action.kind === 'verify-totp') {
        const result = await apiEnableTotp(token, action.challenge, code.trim())
        show({ kind: 'recovery', codes: result.recovery_codes })
        loadStatus()
        return
      } else if (action.kind === 'disable-totp') {
        await apiDisableTotp(token, password, code.trim())
      }
      show(null)
      loadStatus()
    } catch (err) {
      setError(passkeyError(err))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const copyCodes = async (codes: string[]) => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      setCopied(true)
    } catch {
      setError('コピーできませんでした。コードを選択してコピーしてください。')
    }
  }

  if (loadError && !status) return <Stack spacing={2}>
    <AuthNotice kind="danger">{loadError}</AuthNotice>
    <IonButton className="auth-button" fill="outline" expand="block" onClick={loadStatus}>もう一度読み込む</IonButton>
  </Stack>

  if (!status) return <div role="status" aria-label="セキュリティ設定を読み込み中"><IonSpinner aria-hidden="true" /></div>

  return <>
    {loadError && <AuthNotice kind="danger" action={<IonButton className="auth-button" fill="clear" onClick={loadStatus}>再読み込み</IonButton>}>{loadError}</AuthNotice>}
    <SectionHeader>パスキー</SectionHeader>
    <IonCard className="auth-card"><IonCardContent><Stack spacing={1.5}>
      <Typography variant="body2">指紋・顔認証や端末のロック解除でログインできます。</Typography>
      {status.passkeys.length === 0 && <Typography color="text.secondary" variant="body2">登録済みのパスキーはありません。</Typography>}
      {status.passkeys.map((passkey) => <Stack key={passkey.id} direction="row" spacing={1} alignItems="center" justifyContent="space-between">
        <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <Typography fontWeight={600}>{passkey.name}</Typography>
          <Typography variant="caption" color="text.secondary">
            {Number.isFinite(passkey.created_at) && new Date(passkey.created_at).toLocaleDateString('ja-JP')}
          </Typography>
        </Box>
        <IonButton className="auth-button" fill="clear" color="danger" aria-label={`${passkey.name}を削除`} onClick={() => show({ kind: 'remove-passkey', passkey })} style={{ flexShrink: 0 }}>削除</IonButton>
      </Stack>)}
      {supportsPasskeys ? <IonButton className="auth-button" fill="outline" expand="block" onClick={() => show({ kind: 'add-passkey' })}>パスキーを追加</IonButton>
        : <Typography color="text.secondary" variant="body2">パスキーの追加は、対応するブラウザーで行ってください。</Typography>}
    </Stack></IonCardContent></IonCard>
    <SectionHeader>2段階認証</SectionHeader>
    <IonCard className="auth-card"><IonCardContent><Stack spacing={1.5}>
      <Typography variant="body2">パスワードや外部サービスでログインするとき、認証アプリのコードで本人確認を追加します。</Typography>
      <Typography fontWeight={600}>{status.totp_enabled ? '有効' : '未設定'}</Typography>
      {status.totp_enabled
        ? <IonButton className="auth-button" color="danger" fill="outline" expand="block" onClick={() => show({ kind: 'disable-totp' })}>2段階認証を解除</IonButton>
        : status.totp_available
          ? <IonButton className="auth-button" fill="outline" expand="block" onClick={() => show({ kind: 'start-totp' })}>認証アプリを設定</IonButton>
          : <Typography color="text.secondary" variant="body2">現在、認証アプリを設定できません。</Typography>}
    </Stack></IonCardContent></IonCard>

    {action && <Modal title={actionTitles[action.kind]} dismissible={action.kind !== 'recovery' && !busy} onClose={() => { if (!submitting.current) show(null) }}>
      {action.kind === 'recovery' ? <Stack spacing={2}>
        <AuthNotice kind="warning">復旧コードはこの画面で一度だけ表示します。認証アプリが使えないときに備えて、安全な場所に保存してください。各コードは1回だけ使えます。</AuthNotice>
        <Box component="ul" sx={{ m: 0, pl: 3, fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
          {action.codes.map((item) => <li key={item}>{item}</li>)}
        </Box>
        {error && <AuthNotice kind="danger">{error}</AuthNotice>}
        <IonButton className="auth-button" fill="outline" expand="block" onClick={() => void copyCodes(action.codes)}>{copied ? 'コピーしました' : '復旧コードをコピー'}</IonButton>
        <IonButton className="auth-button" expand="block" onClick={() => show(null)}>保存を確認して閉じる</IonButton>
      </Stack> : <form onSubmit={(event) => void submit(event)}>
        <Stack spacing={2}>
          {action.kind === 'remove-passkey' && <Typography>「{action.passkey.name}」を家計簿から削除します。</Typography>}
          {action.kind === 'add-passkey' && <AuthInput label="パスキーの名前" name="passkey-name" value={name} onValueChange={setName} placeholder="例：自分のスマートフォン" disabled={busy} maxlength={60} required />}
          {needsPassword && <AuthInput label="現在のパスワード" name="password" type="password" autocomplete="current-password" value={password} onValueChange={setPassword} disabled={busy} required />}
          {action.kind === 'verify-totp' && <>
            <Typography variant="body2">認証アプリでQRコードを読み取るか、設定キーを入力してください。</Typography>
            {/^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(action.qr) && <Box component="img" src={action.qr} alt="認証アプリにアカウントを追加するQRコード" sx={{ alignSelf: 'center', display: 'block', width: 184, maxWidth: '100%', bgcolor: 'white' }} />}
            <AuthInput label="設定キー" value={action.secret} readonly />
          </>}
          {(needsTotpCode || needsVerification) && <AuthInput
            label={needsTotpCode ? '6桁の認証コード' : '認証コードまたは復旧コード'}
            name="code"
            value={code}
            onValueChange={setCode}
            normalizeValue={needsTotpCode ? sixDigitCode : undefined}
            autocomplete={needsTotpCode ? 'one-time-code' : 'off'}
            inputmode={needsTotpCode ? 'numeric' : 'text'}
            autocapitalize="off"
            spellcheck={false}
            maxlength={needsTotpCode ? 6 : 32}
            disabled={busy}
            required
          />}
          {error && <AuthNotice kind="danger">{error}</AuthNotice>}
          <IonButton className="auth-button" type="submit" expand="block" disabled={busy || !valid}>
            {busy ? '処理中…' : action.kind === 'verify-totp' ? '有効にする' : action.kind === 'start-totp' ? '次へ' : actionTitles[action.kind]}
          </IonButton>
          <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={() => show(null)}>キャンセル</IonButton>
        </Stack>
      </form>}
    </Modal>}
  </>
}
