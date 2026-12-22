import { useEffect, useRef, useState } from 'react'
import { IonButton, IonCard, IonCardContent, IonSpinner } from '@ionic/react'
import { Stack, Typography } from '@mui/material'
import { apiSocialCancel, apiSocialComplete, type MfaChallenge } from '../api'
import { AuthNotice } from '../components/AuthUi'
import { MfaChallengeForm } from '../components/MfaChallengeForm'
import { socialError } from '../components/SocialLogin'
import { socialFailureMessage, type SocialOutcome } from '../socialCallback'
import { useStore } from '../store'
import { AuthScreen, type SocialSignup } from './AuthScreen'

export function SocialCallbackScreen({ outcome, onDone }: { outcome: SocialOutcome; onDone: (linked?: boolean) => void }) {
  const s = useStore()
  const started = useRef(false)
  const [signup, setSignup] = useState<SocialSignup | null>(null)
  const [mfa, setMfa] = useState<MfaChallenge | null>(null)
  const [error, setError] = useState(socialFailureMessage(outcome))
  useEffect(() => {
    if (started.current || outcome !== 'complete') return
    started.current = true // StrictMode must not exchange a one-use flow twice.
    void apiSocialComplete(s.account?.token, true).then(async (response) => {
      if (response.status === 'signup') { setSignup({ provider: response.provider, nickname: '', email: '', ...response.profile }); return }
      if (response.status === 'mfa_required') { setMfa(response); return }
      if (response.status === 'authenticated') await s.acceptSocialAccount(response.account)
      else s.notify('外部サービスと連携しました')
      onDone(response.status === 'linked')
    }).catch((err: unknown) => setError(socialError(err)))
  }, [outcome, onDone, s])
  const cancel = () => { void apiSocialCancel().catch(() => undefined).finally(() => onDone()) }
  if (signup) return <AuthScreen socialSignup={signup} onCancel={cancel} />
  return <main className="auth-page">
    <IonCard className="auth-card"><IonCardContent>
      {mfa ? <MfaChallengeForm challenge={mfa} onCancel={cancel} onAuthenticated={async (account) => {
        await s.acceptSocialAccount(account)
        onDone()
      }} /> : <Stack spacing={2} alignItems="center">
        <Typography component="h1" variant="h6">外部サービスでログイン</Typography>
        {error ? <>
          <AuthNotice kind={outcome === 'cancelled' ? 'info' : 'danger'}>{error}</AuthNotice>
          <IonButton className="auth-button" fill="outline" onClick={cancel}>{outcome === 'cancelled' ? '戻る' : '戻ってやり直す'}</IonButton>
        </> : <Stack spacing={1} alignItems="center" role="status">
          <IonSpinner aria-hidden="true" />
          <Typography>認証を確認しています…</Typography>
        </Stack>}
      </Stack>}
    </IonCardContent></IonCard>
  </main>
}
