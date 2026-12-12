import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IonCheckbox, IonChip } from '@ionic/react'
import { CardContent, Stack, Typography } from '@mui/material'
import { Button, Notice, Card, Field, Modal, SectionHeader, yen } from './ui'
import { SelectField } from './SelectField'
import { emptyDraft, useStore, type ExpenseDraft } from '../store'
import { PAYMENT_TYPE_LABELS, TYPE_EXPENSE } from '../types'
import { matchSmbcPayment } from '../imports/smbc'
import { financialMessageSource } from '../imports/source'
import { GmailAccountChangedError, GMAIL_CONNECTIONS_URL, GMAIL_MERCHANT_LIMIT, gmailAiStatusSummary, gmailCandidateAction, gmailCandidates, gmailCardReviewDetails, gmailCheckRecovery, gmailDateToInput, gmailDisconnectOutcome, gmailPaymentOptions, gmailPaymentTypeMismatch, gmailRequest, googleAuthorizationUrl, pushApplicationKey, pushDeviceId, reviewGmailCandidate, sendPushTest, type GmailCandidate, type GmailDisconnectOutcome, type GmailStatus } from '../imports/gmail'
import { isAndroidNative } from '../native/notifications'
import { isHybridAndroid, isHybridNative } from '../native/runtime'
import { NativeBrowserAccountButton } from './NativeIntegration'
import { AndroidGmailPush } from './AndroidGmailPush'
import './IntegrationControls.css'

function GmailSettingsDetails({ title, status, children }: { title: string; status?: string; children: ReactNode }) {
  return <details className="integration-details">
    <summary>
      <span>{title}</span>
      {status && <span className="integration-details-status">{status}</span>}
    </summary>
    <Stack className="integration-details-body" spacing={1.5}>{children}</Stack>
  </details>
}

export function GmailImport({ onImport, mode = 'settings', onOpenCandidates, focusRequest }: {
  onImport: (draft: ExpenseDraft, eventId?: string, gmailCandidateId?: string) => void
  mode?: 'settings' | 'candidates'
  onOpenCandidates?: () => void
  focusRequest?: { id: number; complete: () => void }
}) {
  const s = useStore()
  const token = s.account?.token
  const native = isAndroidNative() || isHybridNative()
  const [status, setStatus] = useState<GmailStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(!!token)
  const [statusError, setStatusError] = useState(false)
  const [items, setItems] = useState<GmailCandidate[]>([])
  const [selected, setSelected] = useState<GmailCandidate | null>(null)
  const [reviewMerchant, setReviewMerchant] = useState('')
  const [reviewAmount, setReviewAmount] = useState('')
  const [reviewDate, setReviewDate] = useState('')
  const [methodId, setMethodId] = useState('')
  const [paymentOverrideConfirmed, setPaymentOverrideConfirmed] = useState(false)
  const [matchNotice, setMatchNotice] = useState('')
  const [connectConsent, setConnectConsent] = useState(false)
  const [discoveryConsent, setDiscoveryConsent] = useState(false)
  const [trashPermissionConsent, setTrashPermissionConsent] = useState(false)
  const [trashEnableConsent, setTrashEnableConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [disconnectOutcome, setDisconnectOutcome] = useState<GmailDisconnectOutcome | null>(null)
  const [pushReady, setPushReady] = useState(false)
  const [pushSubscribed, setPushSubscribed] = useState(false)
  const generation = useRef(0)
  const [accountChanged, setAccountChanged] = useState(false)
  useEffect(() => () => { generation.current += 1 }, [])
  useEffect(() => {
    generation.current += 1
    setAccountChanged(false)
    setStatus(null); setItems([]); setSelected(null); setDisconnectOutcome(null)
    setStatusError(false); setStatusLoading(!!token); setError(''); setNotice(''); setBusy(false)
    setConnectConsent(false); setDiscoveryConsent(false); setTrashPermissionConsent(false); setTrashEnableConsent(false); setPushReady(false); setPushSubscribed(false)
  }, [token, s.account?.uid])

  const hideStaleAccount = () => {
    generation.current += 1
    setAccountChanged(true)
    setStatus(null)
    setItems([])
    setSelected(null)
    setStatusLoading(false)
    setBusy(false)
  }
  const refresh = async (current = generation.current) => {
    if (!token) return
    if (current === generation.current) { setStatusLoading(true); setStatusError(false) }
    try {
      const value = await gmailRequest<GmailStatus>(s.account, 'gmail/status')
      if (current !== generation.current) return
      setStatus(value)
      if (value.restricted) setSelected(null)
      const rows = mode === 'candidates' && value.connected && !value.restricted ? gmailCandidates(await gmailRequest(s.account, 'gmail/candidates')) : []
      if (current !== generation.current) return
      setItems(rows)
      return value
    } catch (err) {
      if (current === generation.current) {
        if (err instanceof GmailAccountChangedError) hideStaleAccount()
        else setStatusError(true)
      }
      throw err
    } finally {
      if (current === generation.current) setStatusLoading(false)
    }
  }
  useEffect(() => {
    if (token) void refresh().catch(() => { /* An explicit refresh surfaces connection errors. */ })
    const connected = () => { if (token) void refresh().catch(() => { /* Manual refresh remains available. */ }) }
    window.addEventListener('kakeibo:gmail-connected', connected)
    return () => window.removeEventListener('kakeibo:gmail-connected', connected)
  }, [token, s.account?.uid])
  useEffect(() => {
    if (mode !== 'candidates' || !token) return
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => { /* The candidate screen shows refresh errors. */ })
    }
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [mode, token, s.account?.uid])
  useEffect(() => {
    if (mode !== 'settings' || !token || native || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window) || !window.isSecureContext) return
    const current = generation.current
    void navigator.serviceWorker.ready.then(async (registration) => {
      if (!registration?.active) return
      const config = await gmailRequest<{ configured: boolean; publicKey: string }>(s.account, 'push/config')
      const subscription = await registration.pushManager.getSubscription()
      if (current === generation.current) { setPushReady(config.configured); setPushSubscribed(!!subscription) }
    }).catch(() => { /* Permission is never requested by mounting settings. */ })
  }, [mode, token, native])

  const run = async (operation: () => Promise<void>) => {
    const current = generation.current
    setBusy(true); setError(''); setNotice('')
    try { await operation() }
    catch (err) {
      if (current === generation.current) {
        if (err instanceof GmailAccountChangedError) hideStaleAccount()
        else setError(err instanceof Error ? err.message : '操作に失敗しました')
      }
    }
    finally { if (current === generation.current) setBusy(false) }
  }
  const settings = async (enabled: boolean, aiEnabled: boolean, discoveryEnabled = status?.discoveryEnabled === true, preserveConsent = status?.discoveryEnabled === true) => {
    if (!token) return
    await gmailRequest(s.account, 'gmail/settings', {
      enabled, aiEnabled, aiConsent: aiEnabled && preserveConsent,
      discoveryEnabled, discoveryConsent: discoveryEnabled && preserveConsent,
    })
    await refresh()
    setDiscoveryConsent(false)
  }
  const checkMail = async () => {
    const current = generation.current
    const result = await gmailRequest<{ added: number }>(s.account, 'gmail/check', {})
    if (current !== generation.current) return
    const updated = await refresh(current)
    if (current !== generation.current || !updated || updated.lastError) return
    setNotice(result.added > 0 ? `候補を${result.added}件追加しました` : '新しい明細候補の追加はありませんでした。')
  }
  const subscribe = async () => {
    if (!token || native) return
    // Preserve the explicit click's user activation (notably on iOS); do not await network first.
    if (await Notification.requestPermission() !== 'granted') throw new Error('通知が許可されませんでした。端末・ブラウザーの設定をご確認ください')
    const registration = await navigator.serviceWorker.getRegistration('/')
    if (!registration?.active) throw new Error('アプリを最新版に更新して、もう一度開いてください')
    const config = await gmailRequest<{ configured: boolean; publicKey: string }>(s.account, 'push/config')
    if (!config.configured) throw new Error('サーバー側の通知設定が必要です')
    const key = pushApplicationKey(config.publicKey)
    const existing = await registration.pushManager.getSubscription()
    const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    try {
      await gmailRequest(s.account, 'push/subscribe', { subscription: subscription.toJSON(), deviceId: pushDeviceId(localStorage) })
    } catch (err) {
      if (!existing) await subscription.unsubscribe().catch(() => false)
      throw err
    }
    setPushSubscribed(true); setNotice('この端末に明細候補の通知を送ります。通知は金額や店名を表示しません。')
  }
  const unsubscribe = async () => {
    if (!token) return
    const registration = await navigator.serviceWorker.getRegistration('/')
    const subscription = await registration?.pushManager.getSubscription()
    if (subscription) {
      await gmailRequest(s.account, 'push/unsubscribe', { endpoint: subscription.endpoint, deviceId: pushDeviceId(localStorage) })
      if (!await subscription.unsubscribe()) throw new Error('サーバーへの通知停止は完了しました。端末の通知設定も確認してください')
    }
    setPushSubscribed(false)
  }
  const testPush = async () => {
    if (!token || native) return
    const current = generation.current
    if (Notification.permission !== 'granted') {
      setPushSubscribed(false)
      throw new Error('通知の許可がありません。この端末の通知を登録・再登録してください')
    }
    const registration = await navigator.serviceWorker.getRegistration('/')
    const subscription = await registration?.pushManager.getSubscription()
    if (current !== generation.current) return
    if (!registration?.active || !subscription) {
      setPushSubscribed(false)
      throw new Error('この端末の通知登録を確認できません。通知を登録・再登録してください')
    }
    await sendPushTest(s.account, subscription.endpoint, pushDeviceId(localStorage))
    if (current === generation.current) setNotice('通知サービスにテスト通知を送信しました。端末に表示されるか確認してください。')
  }
  const review = (item: GmailCandidate) => {
    const matched = item.candidate.kind === 'card_usage' ? matchSmbcPayment(item.candidate, s.paymentMethods) : { id: '', message: '' }
    const recommended = s.paymentMethods.find((method) => method.id === matched.id)
    const message = recommended ? `自動照合のおすすめ：${recommended.name}。${matched.message}` : matched.message
    setReviewMerchant(item.candidate.merchant)
    setReviewAmount(item.candidate.amountYen === null ? '' : String(item.candidate.amountYen))
    setSelected(item); setReviewDate(gmailDateToInput(item.candidate.purchasedAtMillis)); setMethodId(matched.id); setPaymentOverrideConfirmed(false); setMatchNotice(message); setError('')
  }
  const continueToEntry = async () => {
    if (!selected) return
    const current = generation.current
    let reviewed = selected
    const candidateBeforeReview = selected.candidate
    const method = s.paymentMethods.find((row) => !row.deleted && row.id === methodId)
    if (!method || !gmailPaymentOptions([method]).length) throw new Error('記録する決済方法を選択してください')
    if (gmailPaymentTypeMismatch(candidateBeforeReview, method) && !paymentOverrideConfirmed) throw new Error('AIの推定と異なる決済方法です。実際の支払いを確認してください')
    const details = gmailCardReviewDetails(candidateBeforeReview, reviewMerchant, reviewAmount, reviewDate)
    if (!details) throw new Error('利用先・金額・日時を確認してください')
    const { merchant, amountYen, purchasedAtMillis } = details
    const corrections = {
      ...(merchant !== candidateBeforeReview.merchant ? { merchant } : {}),
      ...(amountYen !== candidateBeforeReview.amountYen ? { amountYen } : {}),
    }
    if (purchasedAtMillis !== candidateBeforeReview.purchasedAtMillis || Object.keys(corrections).length > 0) {
      if (!token) throw new Error('Gmailにログインしてください')
      const expectedSource = await financialMessageSource(candidateBeforeReview)
      if (current !== generation.current) return
      const response = await reviewGmailCandidate(s.account, selected.id, purchasedAtMillis, expectedSource, corrections)
      if (current !== generation.current) return
      const expectedReviewedSource = await financialMessageSource({ ...candidateBeforeReview, ...details })
      if (current !== generation.current) return
      if (response.source !== expectedReviewedSource) throw new Error('更新後の候補と記録元を確認できませんでした。候補一覧を更新してください')
      reviewed = response
      setItems((rows) => rows.map((row) => row.id === response.id ? response : row))
      setSelected(reviewed)
    }
    const source = await financialMessageSource(reviewed.candidate)
    if (current !== generation.current) return
    if (s.expenses.some((row) => !row.deleted && row.source === source)) throw new Error('同じ内容は登録済みです。履歴を確認し、この候補を除外してください')
    onImport({ ...emptyDraft(), type: TYPE_EXPENSE, title: merchant, amountYen: String(amountYen), purchasedAtMillis, paymentMethodId: method.id, cashAccountId: method.cashAccountId ?? '', source }, undefined, reviewed.id)
  }
  const candidate = selected?.candidate
  const validReview = candidate && gmailCardReviewDetails(candidate, reviewMerchant, reviewAmount, reviewDate)
  const methods = gmailPaymentOptions(s.paymentMethods)
  const selectedMethod = methods.find((method) => method.id === methodId)
  const paymentMismatch = !!candidate && gmailPaymentTypeMismatch(candidate, selectedMethod)
  const aiStatus = gmailAiStatusSummary(status).kind
  const restricted = status?.restricted === true
  const recovery = gmailCheckRecovery(status?.lastError)
  const canCheckMail = !!(status?.configured && status.enabled && aiStatus === 'discovery-enabled' && !restricted && !statusError)
  const showRetryAction = recovery === 'retry' && canCheckMail
  const showCheckAction = canCheckMail && status?.pendingCount === 0 && (!status.lastError || showRetryAction)
  const showCandidates = !!token && status?.connected === true && !restricted
  useEffect(() => {
    if (mode !== 'candidates' || !focusRequest?.id || !showCandidates) return
    document.getElementById('gmail-candidates')?.scrollIntoView({ block: 'start' })
    focusRequest.complete()
  }, [focusRequest, mode, showCandidates])
  if (accountChanged) return <Notice tone="warning" action={<Button onClick={() => location.reload()}>開き直す</Button>}>アカウントが切り替わりました。Gmail連携を使うには画面を開き直してください。</Notice>
  if (mode === 'candidates' && !showCandidates) return null
  const candidateKindLabels: Record<GmailCandidate['candidate']['kind'], string> = {
    card_usage: 'カード・決済利用', bank_notice: '銀行入出金', card_bill: 'カード請求',
    prepaid_charge: 'プリペイドチャージ', refund: '返金・取消', unsupported: '内容要確認',
  }
  const candidateKindNotes: Record<GmailCandidate['candidate']['kind'], string> = {
    card_usage: '利用通知の候補です。元メールと照合し、確認後に支出入力へ進めます。',
    bank_notice: '入出金通知は既存の支出や収入と重なる場合があるため、確認のみできます。',
    card_bill: '請求額は個別の利用明細と重なるため、支出として登録できません。',
    prepaid_charge: 'チャージ額は支払い元の支出と重なる場合があるため、確認のみできます。',
    refund: '返金・取消は元の支出との照合が必要なため、確認のみできます。',
    unsupported: '取引種別や必要項目を確定できないため、確認のみできます。',
  }

  return <>
    <SectionHeader>{mode === 'settings' ? 'Gmail・AI連携' : 'Gmailの明細候補'}</SectionHeader>
    <Card id={mode === 'settings' ? 'gmail-integration' : 'gmail-candidates'} sx={{ scrollMarginTop: 'calc(5rem + env(safe-area-inset-top, 0px))' }}><CardContent><Stack spacing={2}>
      {mode === 'settings' && <>
        {!token && <Typography variant="body2">Gmailを連携するにはログインしてください。</Typography>}
        {restricted && <Typography variant="body2">現在、このアカウントではGmail連携を利用できません。</Typography>}
        {statusLoading && !status && <Typography variant="body2">接続状態を読み込み中…</Typography>}
        {statusError && <Notice tone="error">接続状態を取得できませんでした。</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {notice && <Notice tone="success">{notice}</Notice>}
        {disconnectOutcome && <Notice tone={disconnectOutcome.disconnected && disconnectOutcome.revoked ? 'success' : 'warning'}>
          {disconnectOutcome.message}
          {disconnectOutcome.disconnected && !disconnectOutcome.revoked && <> <a href={GMAIL_CONNECTIONS_URL} target="_blank" rel="noreferrer">Googleアカウントからアクセスを削除</a></>}
        </Notice>}
        {statusError && <Button variant="outline" disabled={busy || statusLoading} onClick={() => void refresh().catch(() => { /* The status error is shown above. */ })}>再試行</Button>}
        {token && status && !restricted && (status.connected ? <>
          <Stack spacing={0.25}>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{status.email || 'Gmail接続済み'}</Typography>
            {(!status.enabled || aiStatus === 'discovery-enabled') && <Typography variant="caption" color="text.secondary">
              {status.enabled ? '自動確認オン' : '自動確認を停止中'}
            </Typography>}
          </Stack>
          {status.lastError && <Notice tone="warning">{recovery === 'review' ? '候補が上限に達しました。' : status.lastError}</Notice>}
          {showCheckAction
            ? <Button disabled={busy || statusLoading} onClick={() => void run(checkMail)}>{showRetryAction ? 'メール確認を再試行' : '今すぐメールを確認'}</Button>
            : onOpenCandidates && <Button disabled={busy} onClick={onOpenCandidates}>明細候補を確認（{status.pendingCount}件）</Button>}
          {showRetryAction && !showCheckAction && <Button variant="outline" disabled={busy || statusLoading} onClick={() => void run(checkMail)}>メール確認を再試行</Button>}
          {recovery === 'reconnect' && !statusError && isHybridNative() && <NativeBrowserAccountButton />}
          {recovery === 'reconnect' && !statusError && !native && <Button variant="outline" disabled={busy || statusLoading || !status.configured} onClick={() => void run(async () => {
            if (!window.confirm('Gmailを接続し直すと、保留中の候補とAI利用への同意がリセットされます。保存済みの家計簿データは残ります。Google画面では、現在接続しているものと同じGmailアカウントを選んでください。続けますか？')) return
            const result = await gmailRequest<{ url: string }>(s.account, 'gmail/start', { consent: true })
            window.location.assign(googleAuthorizationUrl(result.url))
          })}>Googleで接続し直す</Button>}
          <GmailSettingsDetails
            title={aiStatus === 'consent-required' ? 'AI明細検出を設定' : 'AI明細検出'}
            status={aiStatus === 'server-setup' ? 'サーバー設定待ち' : aiStatus === 'discovery-enabled' ? 'オン' : undefined}
          >
            {status.discoveryEnabled ? <>
              <Typography variant="body2">今日の利用 {status.aiUsedToday ?? 0} / {status.aiDailyLimit ?? 20} 回（UTC 0時にリセット）</Typography>
              {!!status.discoveryFailedCount && <Notice tone="warning">AIで処理できなかったメールが{status.discoveryFailedCount}件あります。必要な明細は手動で取り込んでください。</Notice>}
              <Button variant="outline" disabled={busy} onClick={() => void run(() => settings(status.enabled, false, false, false))}>AI明細検出を停止</Button>
            </> : status.discoveryAvailable === true ? <>
              <Typography variant="body2">有効化後に届くカード・銀行・電子マネーの明細候補だけを確認します。加工した件名と取引に関する本文をOpenAIに送り、明細候補を作ります。匿名化には限界があり、誤判定もあります。</Typography>
              <Typography variant="body2">費用は運営が負担します。上限は1人あたり1日{status.aiDailyLimit ?? 20}回（UTC）です。</Typography>
              <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={discoveryConsent} disabled={busy} onIonChange={(event) => setDiscoveryConsent(event.detail.checked)}>上記のデータ送信と利用条件に同意する</IonCheckbox>
              <Button variant="outline" disabled={busy || !discoveryConsent} onClick={() => void run(async () => {
                if (!token) return
                await gmailRequest(s.account, 'gmail/settings', { enabled: status.enabled, aiEnabled: true, aiConsent: true, discoveryEnabled: true, discoveryConsent: true })
                await refresh(); setDiscoveryConsent(false)
              })}>AI明細検出を有効にする</Button>
            </> : <Typography variant="body2">AI明細検出はサーバーの設定ができ次第利用できます。</Typography>}
          </GmailSettingsDetails>
          <GmailSettingsDetails title="詳細設定" status={status.trashFailedCount ? 'メール移動に失敗' : status.trashEnabled ? 'ゴミ箱移動オン' : undefined}>
            <Typography variant="body2" color="text.secondary">自動確認は約{Math.max(1, Math.round((status.intervalSeconds || 300) / 60))}分間隔です。サーバー停止中は待機します。</Typography>
            {!!status.lastCheckedAt && <Typography variant="caption" color="text.secondary">最終確認 {new Date(status.lastCheckedAt < 1e12 ? status.lastCheckedAt * 1000 : status.lastCheckedAt).toLocaleString('ja-JP')}</Typography>}
            {recovery !== 'reconnect' && <Button variant="outline" disabled={busy} onClick={() => void run(() => settings(!status.enabled, status.aiEnabled, status.discoveryEnabled === true, status.discoveryEnabled === true))}>{status.enabled ? '自動確認を停止' : '自動確認を再開'}</Button>}
            {canCheckMail && !status.lastError && !showCheckAction && <Button variant="outline" disabled={busy || statusLoading} onClick={() => void run(checkMail)}>今すぐメールを確認</Button>}
            {isHybridAndroid() && s.account && <GmailSettingsDetails title="Gmail候補通知">
              <AndroidGmailPush key={s.account.uid} account={s.account} eligible={status.enabled && aiStatus === 'discovery-enabled'} />
            </GmailSettingsDetails>}
            {!native && <GmailSettingsDetails title="この端末への通知" status={pushReady ? pushSubscribed ? '登録済み' : '未登録' : undefined}>
              {pushReady ? <>
                <Typography variant="body2">明細候補が見つかったことを通知します。通知に金額や店名は含まれません。</Typography>
                <Button variant="outline" disabled={busy} onClick={() => void run(subscribe)}>{pushSubscribed ? '通知を再登録' : '通知を登録'}</Button>
                {pushSubscribed && <>
                  <Button variant="text" disabled={busy} onClick={() => void run(testPush)}>テスト通知を送る</Button>
                  <Button variant="text" disabled={busy} onClick={() => void run(unsubscribe)}>通知を停止</Button>
                </>}
              </> : <Typography variant="body2">対応ブラウザーとサーバーの通知設定が必要です。iPhoneではホーム画面に追加したアプリから登録できます。</Typography>}
            </GmailSettingsDetails>}
            <GmailSettingsDetails title="元メールのゴミ箱移動" status={status.trashEnabled ? 'オン' : 'オフ'}>
              <Typography variant="body2">保存がサーバーで完了した後、元メール1通だけをゴミ箱へ移動します。Gmailでは通常30日後に完全削除されます。</Typography>
              <Typography variant="body2">有効化後に検出した利用候補が対象です。既存候補や過去のメールは対象になりません。停止すると待機中の移動は取り消されますが、処理中のものは止められません。</Typography>
              {!!status.trashPendingCount && <Typography variant="body2">移動待ち {status.trashPendingCount}件</Typography>}
              {!!status.trashFailedCount && <Notice tone="warning">移動失敗 {status.trashFailedCount}件。元メールはGmailで確認してください。保存済みの明細は残っています。</Notice>}
              {!status.trashCapable ? <>
                <Typography variant="body2">Googleの許可画面には読み取り・作成・送信・管理の権限が表示されます。アプリがメールを送信することはありません。権限を追加した後、この画面で移動を有効にしてください。</Typography>
                {native && isHybridNative() ? <Typography variant="body2">追加権限は下のブラウザーから許可してください。</Typography> : <>
                  <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={trashPermissionConsent} disabled={busy || native} onIonChange={(event) => setTrashPermissionConsent(event.detail.checked)}>上記の追加権限とゴミ箱の扱いに同意する</IonCheckbox>
                  <Button variant="outline" disabled={busy || native || !status.configured || !trashPermissionConsent} onClick={() => void run(async () => {
                    if (!window.confirm('追加権限で再接続すると、現在の未確認候補とAI明細検出への同意がリセットされます。保存済みの家計簿は残ります。Google画面で同じGmailアカウントを選び、戻った後にAI明細検出と元メールの移動をそれぞれ有効にしてください。続けますか？')) return
                    const result = await gmailRequest<{ url: string }>(s.account, 'gmail/start', { consent: true, trashConsent: true })
                    window.location.assign(googleAuthorizationUrl(result.url))
                  })}>Gmailの追加権限を許可する</Button>
                </>}
              </> : status.trashEnabled
                ? <Button variant="outline" disabled={busy} onClick={() => void run(async () => { await gmailRequest<{ ok: boolean }>(s.account, 'gmail/trash-settings', { enabled: false, consent: false }); await refresh(); setTrashEnableConsent(false) })}>自動移動を停止</Button>
                : <>
                  <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={trashEnableConsent} disabled={busy} onIonChange={(event) => setTrashEnableConsent(event.detail.checked)}>保存後に元メールをゴミ箱へ移動することに同意する</IonCheckbox>
                  <Button variant="outline" disabled={busy || !trashEnableConsent} onClick={() => void run(async () => { await gmailRequest<{ ok: boolean }>(s.account, 'gmail/trash-settings', { enabled: true, consent: true }); await refresh(); setTrashEnableConsent(false) })}>自動移動を有効にする</Button>
                </>}
            </GmailSettingsDetails>
            {isHybridNative() && (recovery !== 'reconnect' || statusError) && <NativeBrowserAccountButton />}
            {native && !statusError && <Button variant="text" disabled={busy || statusLoading} onClick={() => void refresh().catch(() => { /* The status error is shown above. */ })}>接続状態を更新</Button>}
            <Button variant="text" disabled={busy} onClick={() => void run(async () => {
              if (!window.confirm('Gmail連携を解除し、保留中の候補を削除しますか？ 保存済みの家計簿は残ります。')) return
              const current = generation.current
              const result = await gmailRequest<unknown>(s.account, 'gmail/disconnect', {})
              if (current !== generation.current) return
              const outcome = gmailDisconnectOutcome(result)
              setDisconnectOutcome(outcome)
              if (outcome.disconnected) {
                setStatus((currentStatus) => currentStatus ? { ...currentStatus, connected: false, email: '', enabled: false, aiEnabled: false, pendingCount: 0, lastError: '' } : currentStatus)
                setItems([]); setSelected(null); setDiscoveryConsent(false)
              }
              await refresh(current)
            })}>Gmail連携を解除</Button>
          </GmailSettingsDetails>
        </> : !status.configured ? <Typography variant="body2">現在、Gmail連携を利用できません。</Typography> : native ? <>
          <Typography variant="body2">ブラウザーで同じ家計簿アカウントにログインしてGmailを接続してください。</Typography>
          {isHybridNative() && <NativeBrowserAccountButton />}
          {!statusError && <Button variant="text" disabled={busy || statusLoading} onClick={() => void refresh().catch(() => { /* The status error is shown above. */ })}>接続状態を更新</Button>}
        </> : <>
          <Typography variant="body2">明細メールから家計簿の入力候補を作成します。</Typography>
          <Typography variant="body2" color="text.secondary">GoogleでGmail全体の読み取り権限を許可します。接続情報は暗号化して保存し、メール本文は解析時だけ使用します。日時・店名・金額などの候補はサーバーに保存します。AI明細検出には別途同意が必要です。</Typography>
          <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={connectConsent} disabled={busy} onIonChange={(event) => setConnectConsent(event.detail.checked)}>権限とデータの取り扱いに同意する</IonCheckbox>
          <Button disabled={busy || !connectConsent} onClick={() => void run(async () => {
            const result = await gmailRequest<{ url: string }>(s.account, 'gmail/start', { consent: true })
            window.location.assign(googleAuthorizationUrl(result.url))
          })}>GoogleでGmailを接続</Button>
        </>)}
      </>}
      {mode === 'candidates' && <>
        {statusLoading && <Notice tone="info">Gmailの候補を読み込み中です。</Notice>}
        {statusError && <Notice tone="error">候補を更新できませんでした。通信を確認して、もう一度更新してください。</Notice>}
        <Button variant="text" disabled={busy || statusLoading} onClick={() => void refresh().catch(() => { /* The refresh error is shown above. */ })}>候補を更新する</Button>
        {items.length > 0 && <Typography variant="subtitle2">内容を確認してから追加できます</Typography>}
        {!statusLoading && !items.length && !statusError && <Typography variant="body2" color="text.secondary">未確認の候補はありません。</Typography>}
        {items.map((item) => <Card key={item.id} variant="outlined"><CardContent><Stack spacing={1.5}>
          <IonChip style={{ alignSelf: 'flex-start' }}>{candidateKindLabels[item.candidate.kind]}</IonChip>
          <Typography>{item.candidate.merchant || candidateKindLabels[item.candidate.kind]}</Typography>
          <Typography variant="body2">{item.candidate.amountYen === null ? '金額を確認してください' : yen(item.candidate.amountYen)}{item.candidate.purchasedAtMillis ? ` ・ ${new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short' }).format(item.candidate.purchasedAtMillis)}` : ' ・ 日時不明'}</Typography>
          <Button variant="outline" disabled={busy} onClick={() => review(item)}>内容を確認する</Button>
          <Button variant="text" disabled={busy} onClick={() => { if (token) void run(async () => { await gmailCandidateAction(s.account, item.id, 'dismiss'); await refresh() }) }}>この候補を除外する</Button>
        </Stack></CardContent></Card>)}
        {notice && <Notice tone="success">{notice}</Notice>}
        {error && !selected && <Notice tone="error">{error}</Notice>}
      </>}
    </Stack></CardContent></Card>
    {!restricted && candidate && <Modal title="Gmailの明細候補（未保存）" dismissible={!busy} onClose={() => { setSelected(null); setError('') }}><Stack spacing={2}>
      <IonChip style={{ alignSelf: 'flex-start' }}>{candidateKindLabels[candidate.kind]}</IonChip>
      {candidate.kind === 'card_usage' ? <>
        <Field label="利用先" value={reviewMerchant} disabled={busy} onChange={(event) => setReviewMerchant(event.target.value)} maxLength={GMAIL_MERCHANT_LIMIT} />
        <Field label="金額（円）" value={reviewAmount} disabled={busy} onChange={(event) => setReviewAmount(event.target.value)} inputMode="numeric" />
        <Field label="利用日時（日本時間）" type="datetime-local" value={reviewDate} disabled={busy} onChange={(event) => setReviewDate(event.target.value)} />
        <Typography variant="caption" color="text.secondary">空欄や誤りがある場合は、元メールと照合して入力してください。修正は候補にも保存されます。</Typography>
      </> : <>
        <Typography>利用先：{candidate.merchant || '不明'}</Typography>
        <Typography>金額：{candidate.amountYen === null ? '不明' : yen(candidate.amountYen)}</Typography>
        <Typography>日時：{candidate.purchasedAtMillis ? new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'medium' }).format(candidate.purchasedAtMillis) : '不明'}（日本時間）</Typography>
      </>}
      <Typography variant="body2">AIの推定：{candidate.paymentType === 'unknown' ? '決済種別は不明' : PAYMENT_TYPE_LABELS[candidate.paymentType]}（手動で変更できます）</Typography>
      {candidate.cardLastFour && <Typography variant="body2">カード末尾：{candidate.cardLastFour}</Typography>}
      {candidate.kind !== 'card_usage' && <Notice tone="info">{candidateKindNotes[candidate.kind]}</Notice>}
      {candidate.warnings.map((warning, index) => <Typography key={index} variant="caption" color="text.secondary">・{warning}</Typography>)}
      {matchNotice && <Typography variant="caption" color="text.secondary">{matchNotice}</Typography>}
      {candidate.kind === 'card_usage' && <SelectField disabled={busy} label="記録する決済方法" value={methodId} onChange={(value) => { setMethodId(value); setPaymentOverrideConfirmed(false) }}><option value="">選択してください</option>{methods.map((method) => <option key={method.id} value={method.id}>{method.name}（{PAYMENT_TYPE_LABELS[method.type]}）</option>)}</SelectField>}
      {paymentMismatch && <Notice tone="warning"><Stack spacing={1}>
        <Typography variant="body2">AIの推定は「{candidate.paymentType === 'unknown' ? '不明' : PAYMENT_TYPE_LABELS[candidate.paymentType]}」ですが、「{selectedMethod?.name}」を選択しています。元メールと実際に利用した決済方法を確認してください。プリペイドの利用と、チャージ元カードの支払いは別の記録です。</Typography>
        <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" disabled={busy} checked={paymentOverrideConfirmed} onIonChange={(event) => setPaymentOverrideConfirmed(event.detail.checked)}>実際の支払いを確認し、この決済方法で記録します</IonCheckbox>
      </Stack></Notice>}
      {candidate.kind === 'card_usage' && !methods.length && <Notice tone="warning">先に決済タブで対応するカード・デビット・プリペイドを登録してください。</Notice>}
      {candidate.kind === 'card_usage' && <Notice tone="info">元のメール・実際の支払いと照合してください。次の入力画面で確認してから保存できます。</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {candidate.kind === 'card_usage' ? <Button disabled={busy || !selectedMethod || (paymentMismatch && !paymentOverrideConfirmed) || !validReview} onClick={() => void run(continueToEntry)}>入力画面で確認する</Button> : <Typography variant="caption" color="text.secondary">この候補は確認専用で、支出入力には進めません。</Typography>}
      <Button variant="text" disabled={busy} onClick={() => { setSelected(null); setError('') }}>閉じる</Button>
    </Stack></Modal>}
  </>
}
