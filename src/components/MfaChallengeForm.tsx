import { useRef, useState } from 'react'
import { IonButton } from '@ionic/react'
import { Stack, Typography } from '@mui/material'
import { apiCompleteMfa, type MfaChallenge } from '../api'
import type { Account } from '../types'
import { AuthInput, AuthNotice, sixDigitCode } from './AuthUi'

export function MfaChallengeForm({ challenge, onAuthenticated, onCancel }: {
  challenge: MfaChallenge
  onAuthenticated: (account: Account) => Promise<void>
  onCancel: () => void
}) {
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const normalized = code.trim()
  const valid = useRecoveryCode ? normalized.length > 0 : /^[0-9]{6}$/.test(normalized)

  const verify = async () => {
    if (submitting.current || !valid) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      await onAuthenticated(await apiCompleteMfa(challenge.challenge, normalized))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'コードを確認できませんでした。')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return <form onSubmit={(event) => { event.preventDefault(); void verify() }}>
    <Stack spacing={2}>
      <Typography component="h2" variant="h6">2段階認証</Typography>
      <Typography color="text.secondary" variant="body2">
        {useRecoveryCode ? '設定時に保存した、未使用の復旧コードを入力してください。' : '認証アプリに表示されている6桁のコードを入力してください。'}
      </Typography>
      <AuthInput
        autofocus
        label={useRecoveryCode ? '復旧コード' : '認証コード'}
        name="code"
        value={code}
        disabled={busy}
        onValueChange={setCode}
        normalizeValue={useRecoveryCode ? undefined : sixDigitCode}
        autocomplete={useRecoveryCode ? 'off' : 'one-time-code'}
        inputmode={useRecoveryCode ? 'text' : 'numeric'}
        autocapitalize="off"
        spellcheck={false}
        maxlength={useRecoveryCode ? 32 : 6}
      />
      {error && <AuthNotice kind="danger">{error}</AuthNotice>}
      <IonButton className="auth-button" type="submit" expand="block" disabled={!valid || busy}>認証する</IonButton>
      <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={() => {
        setUseRecoveryCode(!useRecoveryCode)
        setCode('')
        setError('')
      }}>{useRecoveryCode ? '認証アプリを使う' : '復旧コードを使う'}</IonButton>
      <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={onCancel}>ログインに戻る</IonButton>
    </Stack>
  </form>
}
