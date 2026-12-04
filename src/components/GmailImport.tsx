import { useEffect, useRef, useState } from 'react'
import { IonCheckbox, IonChip } from '@ionic/react'
import { CardContent, Stack, Typography } from '@mui/material'
import { Button, Notice, Card, Field, Modal, SectionHeader, yen } from './ui'
import { SelectField } from './SelectField'
import { emptyDraft, useStore, type ExpenseDraft } from '../store'
import { PAYMENT_TYPE_LABELS, TYPE_EXPENSE } from '../types'
import { matchSmbcPayment } from '../imports/smbc'
import { financialMessageSource } from '../imports/source'
import { GmailAccountChangedError, GMAIL_CONNECTIONS_URL, GMAIL_MERCHANT_LIMIT, gmailAiStatusSummary, gmailCandidateAction, gmailCandidates, gmailCardReviewDetails, gmailDateToInput, gmailDisconnectOutcome, gmailPaymentOptions, gmailPaymentTypeMismatch, gmailRequest, googleAuthorizationUrl, pushApplicationKey, pushDeviceId, reviewGmailCandidate, sendPushTest, type GmailCandidate, type GmailDisconnectOutcome, type GmailStatus } from '../imports/gmail'
import { isAndroidNative } from '../native/notifications'
import { isHybridNative } from '../native/runtime'
import { NativeBrowserAccountButton } from './NativeIntegration'
import './IntegrationControls.css'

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
      if (current === generation.current) setItems(rows)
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
  const aiStatus = gmailAiStatusSummary(status)
  const restricted = status?.restricted === true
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
    <SectionHeader>{mode === 'settings' ? 'Gmailの利用通知を自動確認' : 'Gmailの明細候補'}</SectionHeader>
    <Card id={mode === 'settings' ? 'gmail-integration' : 'gmail-candidates'} sx={{ scrollMarginTop: 'calc(5rem + env(safe-area-inset-top, 0px))' }}><CardContent><Stack spacing={2}>
      {mode === 'settings' && <Typography variant="body2">カード・銀行・電子マネーの明細メールから候補を作り、内容を確認してから家計簿に追加できます。</Typography>}
      {mode === 'settings' && (!token ? <Notice tone="info">Gmail連携には家計簿アカウントへのログインが必要です。</Notice> : <>
        {restricted && <Notice tone="info">Gmail連携は現在、承認した少数の利用者に限って試験提供しています。このアカウントでは接続・設定・候補の確認を利用できません。通常の家計簿とGoogleログインは引き続き利用できます。</Notice>}
        {native && !restricted && <Notice tone="info">Gmailの認証はシステムブラウザーで行います。同じ家計簿アカウントで接続した後、この画面で更新すると接続状態・候補を確認できます。{isHybridNative() && <NativeBrowserAccountButton />}</Notice>}
        {statusLoading && <Notice tone="info">{status ? 'Gmailの接続状態を更新しています。' : 'Gmailの接続状態を読み込み中です。'}</Notice>}
        {statusError && <Notice tone="error">最新のGmail接続状態を取得できませんでした。通信を確認し、「接続状態・候補を更新する」から再試行してください。</Notice>}
        {status?.connected && !restricted ? <>
          <Typography variant="body2">接続先：{status.email}</Typography>
          <Stack direction="row" gap={0.5} flexWrap="wrap"><IonChip>Gmail接続済み</IonChip><IonChip>{status.enabled ? status.discoveryEnabled ? '自動確認ON' : '同意待ち・確認待機' : '自動確認OFF'}</IonChip><IonChip>未確認 {status.pendingCount}件</IonChip></Stack>
          <Notice tone={aiStatus.severity}><strong>{aiStatus.label}：</strong>{aiStatus.description}</Notice>
          <Typography variant="caption" color="text.secondary">約{Math.max(1, Math.round((status.intervalSeconds || 300) / 60))}分間隔でサーバーが確認します。即時ではなく、PC・サーバーが停止中は確認できません。初回接続より前のメールは取り込みません。</Typography>
          {!!status.lastCheckedAt && <Typography variant="caption" color="text.secondary">最終確認：{new Date(status.lastCheckedAt < 1e12 ? status.lastCheckedAt * 1000 : status.lastCheckedAt).toLocaleString('ja-JP')}</Typography>}
          {status.lastError && <Notice tone="warning">{status.lastError}</Notice>}
          {status.lastError && !native && <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
            if (!window.confirm('Gmailを接続し直すと、保留中の候補とAI利用への同意がリセットされます。保存済みの家計簿データは残ります。Google画面では、現在接続しているものと同じGmailアカウントを選んでください。続けますか？')) return
            const result = await gmailRequest<{ url: string }>(s.account, 'gmail/start', { consent: true })
            window.location.assign(googleAuthorizationUrl(result.url))
          })}>Googleで接続し直す</Button>}
          <Button variant="outline" disabled={busy} onClick={() => void run(() => settings(!status.enabled, status.aiEnabled, status.discoveryEnabled === true, status.discoveryEnabled === true))}>{status.enabled ? '自動確認を停止する' : '自動確認を再開する'}</Button>
          <Button variant="outline" disabled={busy || !status.enabled || !status.discoveryEnabled} onClick={() => void run(async () => { const result = await gmailRequest<{ added: number }>(s.account, 'gmail/check', {}); await refresh(); setNotice(`${result.added}件の候補を追加しました`) })}>今すぐメールを確認</Button>
          <Typography variant="subtitle2">保存後の元メール</Typography>
          <Notice tone={status.trashEnabled ? 'warning' : 'info'}>
            {status.trashEnabled
              ? 'ON：家計簿への保存がサーバーで完了した後、該当する元メール1通だけをゴミ箱へ移動します。Gmailでは通常30日後に完全削除されます。'
              : '初期設定はOFFです。ONにすると、有効化中に新しく見つかった候補だけが対象です。既存候補や過去のメールは対象になりません。'}
          </Notice>
          <Typography variant="caption" color="text.secondary">自動移動は約5分ごとの確認時に行います。同期・サーバーの停止中は待機し、移動に失敗しても家計簿の記録は取り消されません。新しく検出した利用候補を確認・保存した場合だけが対象です。無効化すると待機中の対象は取り消されますが、処理中のものは止められません。</Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap">
            <IonChip>削除待ち {status.trashPendingCount ?? 0}件</IonChip>
            <IonChip>削除失敗 {status.trashFailedCount ?? 0}件</IonChip>
          </Stack>
          {!!status.trashFailedCount && <Notice tone="warning">元メールの移動を確認できなかった記録があります。Gmailで元メールの状態を確認してください。家計簿の明細は残っています。</Notice>}
          {!status.trashCapable ? <>
            <Typography variant="caption" color="text.secondary">この機能にはGmailのメールをゴミ箱へ移動する追加権限が必要です。Googleの許可画面には読み取り・作成・送信・管理の権限が表示されますが、このアプリがメールを送信することはありません。権限を追加した後も、自動削除は別途有効化するまでOFFです。</Typography>
            <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={trashPermissionConsent} disabled={busy || native} onIonChange={(event) => setTrashPermissionConsent(event.detail.checked)}>追加権限の範囲と、Gmailで通常30日後に完全削除されることを理解して同意する</IonCheckbox>
            <Button variant="outline" disabled={busy || native || !status.configured || !trashPermissionConsent} onClick={() => void run(async () => {
              if (!window.confirm('追加権限で再接続すると、現在の未確認候補とAI明細検出への同意がリセットされます。保存済みの家計簿は残ります。Google画面で同じ受信先アカウントを選び、戻った後にAI明細検出と元メールの自動移動をそれぞれ有効にしてください。続けますか？')) return
              const result = await gmailRequest<{ url: string }>(s.account, 'gmail/start', { consent: true, trashConsent: true })
              window.location.assign(googleAuthorizationUrl(result.url))
            })}>同意してGmailの追加権限を許可する</Button>
          </> : <>
            <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={trashEnableConsent} disabled={busy || status.trashEnabled === true} onIonChange={(event) => setTrashEnableConsent(event.detail.checked)}>保存後に対象メールをゴミ箱へ移動することに同意する</IonCheckbox>
            <Stack direction="row" spacing={1} flexWrap="wrap">
              {status.trashEnabled
                ? <Button variant="outline" disabled={busy} onClick={() => void run(async () => { await gmailRequest<{ ok: boolean }>(s.account, 'gmail/trash-settings', { enabled: false, consent: false }); await refresh(); setTrashEnableConsent(false) })}>自動削除を停止する</Button>
                : <Button variant="outline" disabled={busy || !trashEnableConsent} onClick={() => void run(async () => { await gmailRequest<{ ok: boolean }>(s.account, 'gmail/trash-settings', { enabled: true, consent: true }); await refresh(); setTrashEnableConsent(false) })}>同意して自動削除を有効にする</Button>}
            </Stack>
          </>}
          <Typography variant="subtitle2">AIで明細メールを検出</Typography>
          {status.discoveryEnabled ? <>
            <Notice tone="success"><strong>AI明細検出ON：</strong>カード・銀行・電子マネーの明細メールをまとめて候補にします。新着メールだけが対象です。</Notice>
            <Typography variant="caption" color="text.secondary">AI利用状況：本日 UTC {status.aiUsedToday ?? 0} / {status.aiDailyLimit ?? 20} 回（UTC 0時にリセット）</Typography>
            {!!status.discoveryFailedCount && <Notice tone="warning">AIでの処理に失敗したメールが{status.discoveryFailedCount}件あります。メールの詳細は表示しません。必要な場合は元メールを手動取込に貼り付けて確認してください。</Notice>}
            <Button variant="outline" disabled={busy} onClick={() => void run(() => settings(status.enabled, false, false, false))}>AI明細検出を停止する</Button>
          </> : <>
            <Typography variant="caption" color="text.secondary">有効にすると、カード・銀行・電子マネーの明細メールをAIで判定し、候補を作ります。件名と取引に関する本文を加工してOpenAIへ送信します。人名やリンク等を除きますが匿名化は完全ではなく、誤判定もあり得ます。現在のAPI費用は運営負担で、1利用者あたりUTC日次{status.aiDailyLimit ?? 20}回までです。有効化後に届く新着メールだけが対象で、過去メールを一括解析したり、Gmail全体をAIへ送ったりしません。AIの利用・検出はこの同意をして有効化するまで待機します。</Typography>
            <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={discoveryConsent} disabled={busy || status.discoveryAvailable !== true} onIonChange={(event) => setDiscoveryConsent(event.detail.checked)}>対象範囲、加工した件名・取引に関する本文のOpenAIへの送信、匿名化の限界、精度、費用と上限を理解して同意する</IonCheckbox>
            <Button variant="outline" disabled={busy || !discoveryConsent || status.discoveryAvailable !== true} onClick={() => void run(async () => {
              if (!token) return
              await gmailRequest(s.account, 'gmail/settings', { enabled: status.enabled, aiEnabled: true, aiConsent: true, discoveryEnabled: true, discoveryConsent: true })
              await refresh(); setDiscoveryConsent(false)
            })}>同意してAI明細検出を有効にする</Button>
            {status.discoveryAvailable !== true && <Typography variant="caption" color="text.secondary">AI明細検出は現在サーバー設定待ちです。</Typography>}
          </>}
        </> : status && !restricted ? <>
          <Notice tone={aiStatus.severity}><strong>{aiStatus.label}：</strong>{aiStatus.description}</Notice>
          <Notice tone="info">Googleの許可画面ではGmail全体を読み取れる権限（gmail.readonly）が表示されます。明細メールのAI検出は、この画面で別途同意して有効化するまで行いません。有効化後も対象は新着の明細候補メールです。</Notice>
          <Typography variant="caption" color="text.secondary">Googleの接続トークンをサーバーで暗号化保存します。メール本文は取得・解析時のみ使用し永続保存しません。日時・店名・金額などの候補はサーバーに保存されます。AI明細検出は初期OFFで、明示的に同意するまでメールをAI処理しません。</Typography>
          <Typography variant="caption" color="text.secondary">家計簿へのログイン用Googleアカウントとは別のGmailも選べます。次のGoogle画面で、利用通知を受信しているアカウントを選んでください。</Typography>
          <IonCheckbox className="integration-confirmation" labelPlacement="end" justify="start" checked={connectConsent} disabled={busy || native} onIonChange={(event) => setConnectConsent(event.detail.checked)}>権限・データの取り扱いを理解し、Gmail連携に同意する</IonCheckbox>
          <Button disabled={busy || native || !status?.configured || !connectConsent} onClick={() => void run(async () => { const result = await gmailRequest<{ url: string }>(s.account, 'gmail/start', { consent: true }); window.location.assign(googleAuthorizationUrl(result.url)) })}>GoogleでGmailを接続する</Button>
          {status && !status.configured && <Typography variant="caption" color="text.secondary">サーバー側のGmail連携設定が必要です。</Typography>}
        </> : null}
        {status?.connected && <>
          <Typography variant="subtitle2">この端末への通知</Typography>
          <Typography variant="caption" color="text.secondary">通知には明細候補があることだけを表示します。端末・OSにより届かない場合があります。iPhoneはホーム画面へ追加したPWAから設定してください。</Typography>
          {!native && pushReady ? <>
            <Button variant="outline" disabled={busy} onClick={() => void run(subscribe)}>この端末の通知を登録・再登録する</Button>
            <Button variant="text" disabled={busy || !pushSubscribed} onClick={() => void run(testPush)}>テスト通知を送る</Button>
            {pushSubscribed && <Button variant="text" disabled={busy} onClick={() => void run(unsubscribe)}>この端末への通知を停止</Button>}
            <Typography variant="caption" color="text.secondary">テスト通知にメールや金額は含まれません。送信成功の表示は端末での表示を保証しません。</Typography>
            <Typography variant="caption" color="text.secondary">ログアウト後や通知が届かない場合は、現在の家計簿アカウントで再登録してください。ブラウザーに許可が残っていても、サーバーへの登録が解除されている場合があります。</Typography>
          </> : <Typography variant="caption" color="text.secondary">通知には対応ブラウザー・PWAとサーバー側の通知設定が必要です。候補は通知なしでも下から確認できます。</Typography>}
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
          })}>Gmail連携を解除する</Button>
        </>}
      </>)}
      {mode === 'settings' && <>
        {notice && <Notice tone="success">{notice}</Notice>}
        {disconnectOutcome && <Notice tone={disconnectOutcome.disconnected && disconnectOutcome.revoked ? 'success' : 'warning'}>
        {disconnectOutcome.message}
        {disconnectOutcome.disconnected && !disconnectOutcome.revoked && <> <a href={GMAIL_CONNECTIONS_URL} target="_blank" rel="noreferrer">Googleアカウント設定でアクセスを手動で削除</a></>}
        </Notice>}
        {showCandidates && <Button variant="outline" onClick={onOpenCandidates}>追加画面で候補を確認する</Button>}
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
