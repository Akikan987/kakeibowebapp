import { useState } from 'react'
import CalculateRoundedIcon from '@mui/icons-material/CalculateRounded'
import PasskeyRoundedIcon from '@mui/icons-material/KeyRounded'
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded'
import VisibilityOffRoundedIcon from '@mui/icons-material/VisibilityOffRounded'
import { Alert, Avatar, Box, Button, Container, Divider, IconButton, InputAdornment, Link, Paper, Stack, Tab, Tabs, TextField, Typography } from '@mui/material'
import { SocialLogin, socialError } from '../components/SocialLogin'
import { ApiError, apiCompletePasskeyLogin, apiConfirmRegistration, apiPasskeyLoginOptions, apiSocialRegister, type MfaChallenge } from '../api'
import { MfaChallengeForm } from '../components/MfaChallengeForm'
import { getPasskey, passkeyError, passkeysSupported } from '../passkeys'
import { useStore } from '../store'
import { needsGmailRevocationNotice, setGmailRevocationNotice } from '../accountDeletionNotice'
import { dismissLogoutNotice, getLogoutNotice } from '../logoutStatus'
import { GMAIL_CONNECTIONS_URL } from '../imports/gmail'
import { glassSurface } from '../glass'
import { APP_ORIGIN, isHybridNative } from '../native/runtime'

type Step = 'login' | 'register' | 'verifyRegistration' | 'resetRequest' | 'resetConfirm'

function PasswordField({ label, value, onChange, confirm = false, error = false, creating = false }: {
  label: string; value: string; onChange: (value: string) => void; confirm?: boolean; error?: boolean; creating?: boolean
}) {
  const [visible, setVisible] = useState(false)
  return <TextField label={label} required fullWidth value={value} onChange={(e) => onChange(e.target.value)}
    type={visible ? 'text' : 'password'} autoComplete={creating ? 'new-password' : 'current-password'} error={error}
    helperText={error ? 'パスワードが一致していません' : creating && !confirm ? '8文字以上。アカウントの管理や予備のログインに使います。' : undefined}
    slotProps={{ htmlInput: { minLength: creating ? 8 : 1, maxLength: 256 }, input: { endAdornment:
      <InputAdornment position="end"><IconButton edge="end" aria-label={`${label}を${visible ? '隠す' : '表示'}`} onClick={() => setVisible(!visible)}>
        {visible ? <VisibilityOffRoundedIcon /> : <VisibilityRoundedIcon />}
      </IconButton></InputAdornment> } }} />
}

export function AuthScreen({ socialSignup = false, onCancel }: { socialSignup?: boolean; onCancel?: () => void }) {
  const s = useStore()
  const [revocationNotice, setRevocationNotice] = useState(needsGmailRevocationNotice)
  const [logoutNotice, setLogoutNotice] = useState(getLogoutNotice)
  const [step, setStep] = useState<Step>(socialSignup ? 'register' : 'login')
  const [identifier, setIdentifier] = useState('')
  const [nickname, setNickname] = useState('')
  const [email, setEmail] = useState('')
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
    if (busy || (creating && (!passwordConfirm || password !== passwordConfirm))) return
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

  return <Container maxWidth="sm" sx={{ minHeight: '100%', py: { xs: 3, sm: 6 } }}>
    <Stack alignItems="center" spacing={1} sx={{ mb: 3, textAlign: 'center' }}>
      <Avatar sx={{ width: 56, height: 56, bgcolor: 'primary.main', mb: 0.5 }}><CalculateRoundedIcon fontSize="large" /></Avatar>
      <Typography variant="h4" component="h1" fontWeight={800}>家計簿</Typography>
      <Typography variant="body2" color="text.secondary">毎日のお金を、ひとつの場所で。</Typography>
    </Stack>
    {logoutNotice && !socialSignup && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => {
      dismissLogoutNotice()
      setLogoutNotice(null)
    }}>
      この端末の家計簿は閉じました。{logoutNotice === 'all-devices' ? 'すべての端末のログアウト' : 'サーバーでのログアウト'}は確認できませんでした。
      ログイン状態をすべて終了するには、通信できる状態で再ログインし、設定の「すべての端末からログアウト」を選んでください。
    </Alert>}
    {revocationNotice && !socialSignup && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => {
      setGmailRevocationNotice(false)
      setRevocationNotice(false)
    }}>
      家計簿アカウントの削除は完了しました。Google側のGmailアクセス権は解除を確認できませんでした。
      Gmail連携に使ったGoogleアカウントで<Link href={GMAIL_CONNECTIONS_URL} target="_blank" rel="noopener noreferrer">接続設定</Link>を開き、家計簿のアクセス権を削除してください。
    </Alert>}
    {!socialSignup && !mfa && <Stack spacing={0.75} sx={{ mb: 2.5, textAlign: 'center' }}>
      {s.guestAvailable ? <>
        <Button variant="outlined" disabled={busy} onClick={s.enterOffline} sx={{ minHeight: 44 }}>アカウントなしで使う</Button>
        <Typography variant="caption" color="text.secondary">記録はこの端末に保存します。あとから登録して同期できます。</Typography>
      </> : <Typography variant="body2" color="text.secondary">端末に保存された家計簿を開くには、元のアカウントでログインしてください。</Typography>}
    </Stack>}
    <Paper elevation={0} sx={(theme) => ({ ...glassSurface(theme.palette.mode === 'dark'), p: { xs: 3, sm: 4 }, borderRadius: '24px' })}>
      {mfa ? <MfaChallengeForm challenge={mfa} onAuthenticated={s.acceptSocialAccount} onCancel={() => setMfa(null)} /> : <Stack spacing={3}>
        {!socialSignup && (step === 'login' || step === 'register') ? <>
          <Tabs value={step} variant="fullWidth" onChange={(_, value: Step) => { if (!busy) go(value) }} aria-label="ログインまたは新規登録">
            <Tab label="ログイン" value="login" disabled={busy} /><Tab label="新規登録" value="register" disabled={busy} />
          </Tabs>
          {step === 'login' && passkeysSupported() && <Button variant="outlined" startIcon={<PasskeyRoundedIcon />} disabled={busy} onClick={() => void loginWithPasskey()} sx={{ minHeight: 44 }}>
            パスキーでログイン
          </Button>}
          <SocialLogin disabled={busy} onBusyChange={setBusy} />
          <Divider><Typography variant="caption" color="text.secondary">またはメールなどで{step === 'login' ? 'ログイン' : '登録'}</Typography></Divider>
        </> : <Typography variant="h6" component="h2">{socialSignup ? '初回の登録を完了する' : step === 'verifyRegistration' ? 'メールアドレスを確認' : 'パスワードを再設定'}</Typography>}

        {socialSignup && <Alert severity="info">外部サービスの認証が完了しました。初回だけ家計簿の登録情報と予備のパスワードを設定します。次回から外部サービスでログインできます。登録済みの方は戻って通常ログイン後、設定から連携してください。</Alert>}
        <Box component="form" onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <Stack spacing={2.5}>
            {step === 'login' && <TextField label="メール / ニックネーム / 電話番号" required autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />}
            {step === 'register' && <TextField label="ニックネーム" required autoComplete="nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} slotProps={{ htmlInput: { maxLength: 64 } }} helperText="割り勘で相手に表示される名前です" />}
            {(step === 'register' || step === 'resetRequest' || step === 'resetConfirm') && <TextField label="メールアドレス" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} slotProps={{ htmlInput: { maxLength: 254 } }} />}
            {step === 'verifyRegistration' && <>
              <Typography variant="body2" color="text.secondary">確認コードを送信しました。メールアドレスを確認して、6桁のコードを入力してください。</Typography>
              <TextField label="メールアドレス" value={email} fullWidth slotProps={{ htmlInput: { readOnly: true } }} />
            </>}
            {step === 'resetRequest' && <Typography variant="body2" color="text.secondary">登録したメールアドレスへ、再設定用の6桁コードを送ります。</Typography>}
            {(step === 'resetConfirm' || step === 'verifyRegistration') && <TextField label="メールに届いた6桁コード" required autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6 } }} />}
            {step !== 'resetRequest' && step !== 'verifyRegistration' && <PasswordField label={step === 'resetConfirm' ? '新しいパスワード' : 'パスワード'} value={password} onChange={setPassword} creating={creating} />}
            {creating && <PasswordField label="パスワード（確認）" value={passwordConfirm} onChange={setPasswordConfirm} creating confirm error={mismatch} />}
            {error && <Alert severity="error">{error}</Alert>}
            {step === 'register' && <Typography variant="caption" color="text.secondary">登録前に、下の利用規約とプライバシーポリシーをご確認ください。</Typography>}
            <Button type="submit" variant="contained" size="large" disabled={busy || (creating && (!passwordConfirm || mismatch)) || (step === 'verifyRegistration' && code.length !== 6)} sx={{ minHeight: 48 }}>
              {busy ? '処理中…' : step === 'login' ? 'ログイン' : step === 'register' ? '登録してはじめる' : step === 'verifyRegistration' ? '確認して登録を完了' : step === 'resetRequest' ? 'コードを送る' : 'パスワードを再設定'}
            </Button>
            {step === 'verifyRegistration' && <>
              <Button disabled={busy} onClick={() => { setError(''); setCode(''); setStep('register') }}>登録内容を確認する</Button>
              <Button disabled={busy} onClick={() => { if (!busy) void (async () => {
                setBusy(true); setError('')
                try {
                  const challenge = socialSignup
                    ? await apiSocialRegister(email, nickname, password)
                    : await s.register(email, nickname, password)
                  setVerificationId(challenge.verification_id)
                  setCode('')
                } catch (err) { showAuthError(err) } finally { setBusy(false) }
              })() }}>確認コードを再送</Button>
            </>}
            {step === 'login' && <Button size="small" disabled={busy} onClick={() => go('resetRequest')}>パスワードを忘れた方</Button>}
            {(step.startsWith('reset') || socialSignup) && <Button disabled={busy} onClick={() => { if (socialSignup) onCancel?.(); else go('login') }}>ログイン画面に戻る</Button>}
          </Stack>
        </Box>
      </Stack>}
    </Paper>
    <Stack component="nav" aria-label="利用条件" direction="row" useFlexGap flexWrap="wrap" justifyContent="center" spacing={2.5} sx={{ mt: 1 }}>
      <Link href={`${legalBase}/pr/terms.html`} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>利用規約</Link>
      <Link href={`${legalBase}/pr/privacy.html`} target="_blank" rel="noopener noreferrer" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>プライバシーポリシー</Link>
    </Stack>
  </Container>
}
