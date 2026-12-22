import { useState } from 'react'
import { IonButton, IonCard, IonCardContent, IonIcon, IonLabel, IonSegment, IonSegmentButton } from '@ionic/react'
import { calculatorOutline, eyeOffOutline, eyeOutline, keyOutline } from 'ionicons/icons'
import { Divider, Stack, Typography } from '@mui/material'
import { AuthInput, AuthNotice, sixDigitCode } from '../components/AuthUi'
import { SocialLogin, socialError, socialLabels } from '../components/SocialLogin'
import { ApiError, apiCompletePasskeyLogin, apiConfirmRegistration, apiPasskeyLoginOptions, apiSocialRegister, type MfaChallenge, type SocialProviderId, type SocialSignupProfile } from '../api'
import { MfaChallengeForm } from '../components/MfaChallengeForm'
import { getPasskey, passkeyError, passkeysSupported } from '../passkeys'
import { useStore } from '../store'
import { needsGmailRevocationNotice, setGmailRevocationNotice } from '../accountDeletionNotice'
import { dismissLogoutNotice, getLogoutNotice } from '../logoutStatus'
import { GMAIL_CONNECTIONS_URL } from '../imports/gmail'
import { APP_ORIGIN, isHybridNative } from '../native/runtime'

type Step = 'login' | 'register' | 'verifyRegistration' | 'resetRequest' | 'resetConfirm'

export type SocialSignup = SocialSignupProfile & { provider: SocialProviderId }

function PasswordField({ label, value, onChange, confirm = false, error = false, creating = false, optional = false }: {
  label: string; value: string; onChange: (value: string) => void; confirm?: boolean; error?: boolean; creating?: boolean; optional?: boolean
}) {
  const [visible, setVisible] = useState(false)
  return <AuthInput
    label={label}
    name={confirm ? 'password-confirmation' : 'password'}
    required={!optional}
    value={value}
    onValueChange={onChange}
    type={visible ? 'text' : 'password'}
    autocomplete={creating ? 'new-password' : 'current-password'}
    minlength={creating ? 8 : 1}
    maxlength={256}
    errorText={error ? 'パスワードが一致していません' : undefined}
    helperText={!creating || confirm ? undefined : optional
      ? '空欄でも始められます。入れる場合は8文字以上で、予備のログインやアカウントの管理に使います。'
      : '8文字以上。アカウントの管理や予備のログインに使います。'}
  >
    <IonButton slot="end" type="button" fill="clear" aria-label={`${label}を${visible ? '隠す' : '表示'}`} onClick={() => setVisible((current) => !current)}>
      <IonIcon slot="icon-only" icon={visible ? eyeOffOutline : eyeOutline} aria-hidden="true" />
    </IonButton>
  </AuthInput>
}

export function AuthScreen({ socialSignup, onCancel }: { socialSignup?: SocialSignup; onCancel?: () => void }) {
  const s = useStore()
  const [revocationNotice, setRevocationNotice] = useState(needsGmailRevocationNotice)
  const [logoutNotice, setLogoutNotice] = useState(getLogoutNotice)
  const [step, setStep] = useState<Step>(socialSignup ? 'register' : 'login')
  const [identifier, setIdentifier] = useState('')
  const [nickname, setNickname] = useState(socialSignup?.nickname ?? '')
  const [email, setEmail] = useState(socialSignup?.email ?? '')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [code, setCode] = useState('')
  const [verificationId, setVerificationId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [mfa, setMfa] = useState<MfaChallenge | null>(null)
  const go = (next: Step) => { s.clearMessage(); setError(''); setPassword(''); setPasswordConfirm(''); setStep(next) }
  const mismatch = passwordConfirm !== '' && password !== passwordConfirm
  const creating = step === 'register' || step === 'resetConfirm'
  // The service has already verified this address, so neither a mailed code nor a password is needed.
  const inherited = step === 'register' && Boolean(socialSignup?.email) && email.trim().toLowerCase() === socialSignup?.email
  const confirming = creating && !(inherited && !password)
  const passwordInvalid = confirming && (!passwordConfirm || password !== passwordConfirm)
  const showAuthError = (err: unknown) => {
    if (err instanceof ApiError && err.detail === 'phone enrollment discontinued') {
      go('register')
      setCode('')
      setVerificationId('')
      setError('電話番号を使った新規登録は終了しました。メールアドレスで登録をやり直してください。')
    } else setError(socialError(err))
  }
  const legalBase = isHybridNative() ? APP_ORIGIN : ''
  const submit = async () => {
    if (busy || passwordInvalid) return
    setBusy(true)
    setError('')
    try {
      if (step === 'login') {
        const challenge = await s.login(identifier, password)
        if (challenge) {
          setPassword('')
          setMfa(challenge)
        }
      }
      if (step === 'register') {
        const challenge = socialSignup
          ? await apiSocialRegister(email, nickname, password)
          : await s.register(email, nickname, password)
        if (challenge.status === 'authenticated') {
          await s.acceptSocialAccount(challenge.account, true)
          onCancel?.()
          return
        }
        setVerificationId(challenge.verification_id)
        setCode('')
        setStep('verifyRegistration')
      }
      if (step === 'verifyRegistration') {
        const account = await apiConfirmRegistration(verificationId, code)
        await s.acceptSocialAccount(account, true)
        if (socialSignup) onCancel?.()
      }
      if (step === 'resetRequest' && await s.requestReset(email)) go('resetConfirm')
      if (step === 'resetConfirm' && await s.resetPassword(email, code, password)) go('login')
    } catch (err) { showAuthError(err) } finally { setBusy(false) }
  }

  const loginWithPasskey = async () => {
    if (busy || !passkeysSupported()) return
    setBusy(true)
    setError('')
    s.clearMessage()
    try {
      const { challenge, options } = await apiPasskeyLoginOptions()
      const credential = await getPasskey(options)
      await s.acceptSocialAccount(await apiCompletePasskeyLogin(challenge, credential))
    } catch (err) {
      setError(passkeyError(err))
    } finally {
      setBusy(false)
    }
  }

  return <main className="auth-page">
    <Stack component="header" alignItems="center" spacing={1} sx={{ mb: 3, textAlign: 'center' }}>
      <div className="auth-mark" aria-hidden="true"><IonIcon icon={calculatorOutline} /></div>
      <Typography variant="h4" component="h1" fontWeight={800}>家計簿</Typography>
      <Typography variant="body2" color="text.secondary">毎日のお金を、ひとつの場所で。</Typography>
    </Stack>
    {logoutNotice && !socialSignup && <AuthNotice kind="warning" onClose={() => {
      dismissLogoutNotice()
      setLogoutNotice(null)
    }}>
      この端末の家計簿は閉じました。{logoutNotice === 'all-devices' ? 'すべての端末のログアウト' : 'サーバーでのログアウト'}は確認できませんでした。
      ログイン状態をすべて終了するには、通信できる状態で再ログインし、設定の「すべての端末からログアウト」を選んでください。
    </AuthNotice>}
    {revocationNotice && !socialSignup && <AuthNotice kind="warning" onClose={() => {
      setGmailRevocationNotice(false)
      setRevocationNotice(false)
    }}>
      家計簿アカウントの削除は完了しました。Google側のGmailアクセス権は解除を確認できませんでした。
      Gmail連携に使ったGoogleアカウントで<a href={GMAIL_CONNECTIONS_URL} target="_blank" rel="noopener noreferrer">接続設定</a>を開き、家計簿のアクセス権を削除してください。
    </AuthNotice>}
    {!socialSignup && !mfa && <Stack spacing={0.75} sx={{ mb: 2.5, textAlign: 'center' }}>
      {s.guestAvailable ? <>
        <IonButton className="auth-button" fill="outline" expand="block" disabled={busy} onClick={s.enterOffline}>アカウントなしで使う</IonButton>
        <Typography variant="caption" color="text.secondary">記録はこの端末に保存します。あとから登録して同期できます。</Typography>
      </> : <Typography variant="body2" color="text.secondary">端末に保存された家計簿を開くには、元のアカウントでログインしてください。</Typography>}
    </Stack>}
    <IonCard className="auth-card"><IonCardContent>
      {mfa ? <MfaChallengeForm challenge={mfa} onAuthenticated={s.acceptSocialAccount} onCancel={() => setMfa(null)} /> : <Stack spacing={3}>
        {!socialSignup && (step === 'login' || step === 'register') ? <>
          <IonSegment className="auth-methods" value={step} onIonChange={(event) => {
            const next = event.detail.value
            if (!busy && (next === 'login' || next === 'register')) go(next)
          }} aria-label="ログインまたは新規登録">
            <IonSegmentButton value="login" disabled={busy}><IonLabel>ログイン</IonLabel></IonSegmentButton>
            <IonSegmentButton value="register" disabled={busy}><IonLabel>新規登録</IonLabel></IonSegmentButton>
          </IonSegment>
          {step === 'login' && passkeysSupported() && <IonButton className="auth-button" fill="outline" expand="block" disabled={busy} onClick={() => void loginWithPasskey()}>
            <IonIcon slot="start" icon={keyOutline} aria-hidden="true" />
            パスキーでログイン
          </IonButton>}
          <SocialLogin disabled={busy} onBusyChange={setBusy} />
          <Divider><Typography variant="caption" color="text.secondary">またはメールなどで{step === 'login' ? 'ログイン' : '登録'}</Typography></Divider>
        </> : <Typography variant="h6" component="h2">{socialSignup ? '初回の登録を完了する' : step === 'verifyRegistration' ? 'メールアドレスを確認' : 'パスワードを再設定'}</Typography>}

        {socialSignup && <AuthNotice kind="info">{socialSignup.email
          ? `${socialLabels[socialSignup.provider]}に登録されている内容を引き継ぎました。このまま始められます。`
          : '外部サービスの認証が完了しました。初回だけ家計簿の登録情報と予備のパスワードを設定します。'}次回から外部サービスでログインできます。登録済みの方は戻って通常ログイン後、設定から連携してください。</AuthNotice>}
        <form onSubmit={(event) => { event.preventDefault(); void submit() }}>
          <Stack spacing={2.5}>
            {step === 'login' && <AuthInput label="メール / ニックネーム / 電話番号" name="username" required autocomplete="username" value={identifier} onValueChange={setIdentifier} />}
            {step === 'register' && <AuthInput label="ニックネーム" name="nickname" required autocomplete="nickname" value={nickname} onValueChange={setNickname} maxlength={64} helperText="割り勘で相手に表示される名前です" />}
            {(step === 'register' || step === 'resetRequest' || step === 'resetConfirm') && <AuthInput label="メールアドレス" name="email" type="email" required autocomplete="email" value={email} onValueChange={setEmail} maxlength={254} />}
            {step === 'verifyRegistration' && <>
              <Typography variant="body2" color="text.secondary">確認コードを送信しました。メールアドレスを確認して、6桁のコードを入力してください。</Typography>
              <AuthInput label="メールアドレス" value={email} readonly />
            </>}
            {step === 'resetRequest' && <Typography variant="body2" color="text.secondary">登録したメールアドレスへ、再設定用の6桁コードを送ります。</Typography>}
            {(step === 'resetConfirm' || step === 'verifyRegistration') && <AuthInput label="メールに届いた6桁コード" name="code" required autocomplete="one-time-code" value={code} onValueChange={setCode} normalizeValue={sixDigitCode} inputmode="numeric" pattern="[0-9]{6}" maxlength={6} />}
            {step !== 'resetRequest' && step !== 'verifyRegistration' && <PasswordField label={step === 'resetConfirm' ? '新しいパスワード' : 'パスワード'} value={password} onChange={setPassword} creating={creating} optional={inherited} />}
            {confirming && <PasswordField label="パスワード（確認）" value={passwordConfirm} onChange={setPasswordConfirm} creating confirm error={mismatch} />}
            {error && <AuthNotice kind="danger">{error}</AuthNotice>}
            {step === 'register' && <Typography variant="caption" color="text.secondary">登録前に、下の利用規約とプライバシーポリシーをご確認ください。</Typography>}
            <IonButton className="auth-button" type="submit" expand="block" disabled={busy || passwordInvalid || (step === 'verifyRegistration' && code.length !== 6)}>
              {busy ? '処理中…' : step === 'login' ? 'ログイン' : step === 'register' ? '登録してはじめる' : step === 'verifyRegistration' ? '確認して登録を完了' : step === 'resetRequest' ? 'コードを送る' : 'パスワードを再設定'}
            </IonButton>
            {step === 'verifyRegistration' && <>
              <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={() => { setError(''); setCode(''); setStep('register') }}>登録内容を確認する</IonButton>
              <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={() => { if (!busy) void (async () => {
                setBusy(true); setError('')
                try {
                  const challenge = socialSignup
                    ? await apiSocialRegister(email, nickname, password)
                    : await s.register(email, nickname, password)
                  if (challenge.status === 'authenticated') { await s.acceptSocialAccount(challenge.account, true); onCancel?.(); return }
                  setVerificationId(challenge.verification_id)
                  setCode('')
                } catch (err) { showAuthError(err) } finally { setBusy(false) }
              })() }}>確認コードを再送</IonButton>
            </>}
            {step === 'login' && <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={() => go('resetRequest')}>パスワードを忘れた方</IonButton>}
            {(step.startsWith('reset') || socialSignup) && <IonButton className="auth-button" type="button" fill="clear" disabled={busy} onClick={() => { if (socialSignup) onCancel?.(); else go('login') }}>ログイン画面に戻る</IonButton>}
          </Stack>
        </form>
      </Stack>}
    </IonCardContent></IonCard>
    <nav className="auth-links" aria-label="利用条件">
      <a href={`${legalBase}/pr/terms.html`} target="_blank" rel="noopener noreferrer">利用規約</a>
      <a href={`${legalBase}/pr/privacy.html`} target="_blank" rel="noopener noreferrer">プライバシーポリシー</a>
    </nav>
  </main>
}
