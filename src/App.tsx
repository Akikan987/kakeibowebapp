import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IonApp, IonButton, IonButtons, IonFab, IonFabButton, IonHeader, IonIcon, IonLabel, IonTabBar, IonTabButton, IonToolbar } from '@ionic/react'
import { add, arrowBack, barChartOutline, cardOutline, listOutline, peopleOutline, pieChartOutline, settingsOutline } from 'ionicons/icons'
import {
  Alert,
  Box,
  Snackbar,
  Skeleton,
  Button as MuiButton,
} from '@mui/material'
import { Toast } from './components/ui'
import { AuthScreen } from './screens/AuthScreen'
import { SocialCallbackScreen } from './screens/SocialCallbackScreen'
import { clearAppShortcutFromUrl, parseAppShortcut } from './shortcuts'
import { emptyDraft, useStore, type ExpenseDraft } from './store'
import { TYPE_EXPENSE, TYPE_INCOME, now } from './types'
import { useAppTheme } from './theme'
import { BACK_EXIT_WINDOW_MS, createBackNavigation } from './backNavigation'
import { requestSectionBack } from './sectionNavigation'
import { nativeNotificationCommand } from './native/notifications'
import { createGmailCompletion, GMAIL_COMPLETION_KEY, gmailCandidateAction, gmailCompletionPending, gmailOpenReason, type GmailOpenReason } from './imports/gmail'
import { prefetchScreenAssets } from './screenPrefetch'
import { isHybridNative } from './native/runtime'

const AddScreen = lazy(() => import('./screens/AddScreen').then((module) => ({ default: module.AddScreen })))
const HomeScreen = lazy(() => import('./screens/HomeScreen').then((module) => ({ default: module.HomeScreen })))
const ListScreen = lazy(() => import('./screens/ListScreen').then((module) => ({ default: module.ListScreen })))
const PaymentsScreen = lazy(() => import('./screens/PaymentsScreen').then((module) => ({ default: module.PaymentsScreen })))
const PlanningScreen = lazy(() => import('./screens/PlanningScreen').then((module) => ({ default: module.PlanningScreen })))
const SettingsScreen = lazy(() => import('./screens/SettingsScreen').then((module) => ({ default: module.SettingsScreen })))
const SplitScreen = lazy(() => import('./screens/SplitScreen').then((module) => ({ default: module.SplitScreen })))

type Tab = 'home' | 'planning' | 'list' | 'add' | 'payments' | 'split' | 'settings'
type MainTab = Exclude<Tab, 'add' | 'settings'>
type SettingsDestination = 'index' | 'integrations' | 'data'

const LAST_TAB_KEY = 'kakeibo:last-main-tab'
const MAIN_TABS: MainTab[] = ['home', 'planning', 'list', 'payments', 'split']

const readLastTab = (): MainTab => {
  const saved = localStorage.getItem(LAST_TAB_KEY)
  return MAIN_TABS.includes(saved as MainTab) ? (saved as MainTab) : 'home'
}

const TABS = [
  { key: 'home', label: '収支', icon: barChartOutline },
  { key: 'planning', label: '予算', icon: pieChartOutline },
  { key: 'list', label: '履歴', icon: listOutline },
  { key: 'payments', label: '決済', icon: cardOutline },
  { key: 'split', label: '割り勘', icon: peopleOutline },
] satisfies { key: MainTab; label: string; icon: string }[]

const tabLabel = (tab: MainTab) => TABS.find(({ key }) => key === tab)?.label

export default function App() {
  const s = useStore()
  const { resolvedMode } = useAppTheme()
  const [socialCallback, setSocialCallback] = useState(() => new URLSearchParams(window.location.search).get('social'))
  const lastTab = readLastTab()
  const shortcut = parseAppShortcut(window.location.search)
  const shortcutDraft = shortcut === 'add-expense' || shortcut === 'add-income'
    ? {
        ...emptyDraft(),
        type: shortcut === 'add-income' ? TYPE_INCOME : TYPE_EXPENSE,
        purchasedAtMillis: now(),
      }
    : null
  const initialTab: Tab = shortcutDraft ? 'add' : shortcut === 'withdrawals' ? 'payments' : lastTab
  const [tab, setTab] = useState<Tab>(initialTab)
  const [settingsReturnTab, setSettingsReturnTab] = useState<Exclude<Tab, 'settings'>>(shortcutDraft ? lastTab : initialTab)
  const [sectionParentLabel, setSectionParentLabel] = useState<string | null>(null)
  const [settingsPageRequest, setSettingsPageRequest] = useState<{ section: SettingsDestination; revision: number }>({ section: 'index', revision: 0 })
  const [addReturnTab, setAddReturnTab] = useState<MainTab>(lastTab)
  const [editDraft, setEditDraft] = useState<ExpenseDraft | null>(shortcutDraft)
  const [entryTitle, setEntryTitle] = useState('')
  const [addDraftRevision, setAddDraftRevision] = useState(0)
  const [gmailFocusRequest, setGmailFocusRequest] = useState(0)
  useEffect(() => { if (tab !== 'add') setGmailFocusRequest(0) }, [tab])
  const [nativeImport, setNativeImport] = useState<{ id: string; source: string; owner: string } | null>(null)
  const [gmailImport, setGmailImport] = useState<{ id: string; source: string; owner: string } | null>(null)
  const [gmailPrompt, setGmailPrompt] = useState<GmailOpenReason | null>(() => { const reason = gmailOpenReason(window.location.search); return reason === 'complete' ? null : reason })
  const [gmailCompletion, setGmailCompletion] = useState<'waiting' | 'working' | 'error' | null>(() => gmailCompletionPending(window.location.search, sessionStorage) ? 'waiting' : null)
  const [gmailCompletionError, setGmailCompletionError] = useState('')
  const [gmailCompletionAttempt, setGmailCompletionAttempt] = useState(0)
  const gmailNeedsCompletion = useRef(gmailCompletion !== null)
  const completeGmail = useRef<ReturnType<typeof createGmailCompletion> | null>(null)
  if (!completeGmail.current) completeGmail.current = createGmailCompletion()
  const [gmailAckError, setGmailAckError] = useState(false)
  const [gmailCandidateEditHint, setGmailCandidateEditHint] = useState(false)
  const [nativeAckError, setNativeAckError] = useState(false)
  const [exitHint, setExitHint] = useState(false)
  const currentTab = useRef(tab)
  currentTab.current = tab
  const settingsReturnTabRef = useRef(settingsReturnTab)
  settingsReturnTabRef.current = settingsReturnTab
  const addReturnTabRef = useRef(addReturnTab)
  addReturnTabRef.current = addReturnTab
  const closeEntry = useCallback(() => {
    setNativeImport(null)
    setGmailImport(null)
    setEditDraft(null)
    setEntryTitle('')
    setTab(addReturnTabRef.current)
  }, [])
  const goBackWithinScreen = useCallback(() => {
    if (requestSectionBack(window)) return true
    if (currentTab.current === 'add') {
      closeEntry()
      return true
    }
    if (currentTab.current !== 'settings') return false
    setTab(settingsReturnTabRef.current)
    return true
  }, [closeEntry])
  const content = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (content.current) content.current.scrollTop = 0 }, [tab])
  const backNavigation = useRef<ReturnType<typeof createBackNavigation> | null>(null)
  const previousOwner = useRef(s.account?.uid)
  useEffect(() => {
    if (previousOwner.current === s.account?.uid) return
    previousOwner.current = s.account?.uid
    setEditDraft(null)
    setNativeImport(null)
    setGmailImport(null)
    setTab(readLastTab())
  }, [s.account?.uid])

  const openSettings = (section: SettingsDestination = 'index') => {
    setSettingsPageRequest((request) => ({ section, revision: request.revision + 1 }))
    if (tab !== 'settings') setSettingsReturnTab(tab)
    setTab('settings')
  }

  const openEntry = (returnTab: MainTab, useSelectedMonth = false) => {
    setNativeImport(null)
    setGmailImport(null)
    setAddReturnTab(returnTab)
    const today = new Date()
    const { year, month } = s.month
    const date = useSelectedMonth && (today.getFullYear() !== year || today.getMonth() !== month - 1)
      ? new Date(year, month - 1, 1, 12)
      : today
    setEditDraft({ ...emptyDraft(), type: TYPE_EXPENSE, purchasedAtMillis: date.getTime() })
    setTab('add')
  }

  const openGmailCandidates = () => {
    setGmailPrompt(null)
    if (editDraft?.editingId) {
      setGmailCandidateEditHint(true)
      return
    }
    if (tab !== 'add') {
      setAddReturnTab(tab === 'settings' ? (settingsReturnTab === 'add' ? lastTab : settingsReturnTab) : tab)
      setTab('add')
    }
    setGmailFocusRequest((request) => request + 1)
  }

  const clearGmailCompletion = () => {
    gmailNeedsCompletion.current = false
    try { sessionStorage.removeItem(GMAIL_COMPLETION_KEY) } catch { /* Completion contains no credentials. */ }
    const url = new URL(window.location.href)
    if (url.searchParams.get('gmail') === 'complete') {
      url.searchParams.delete('gmail')
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
    setGmailCompletion(null)
  }
  useEffect(() => {
    if (!gmailNeedsCompletion.current) return
    if (!s.account?.uid || !s.account.token) { setGmailCompletion('waiting'); return }
    let active = true
    setGmailCompletion('working'); setGmailCompletionError('')
    // The server binds the staged Google token to the initiating account/session.
    void completeGmail.current!(s.account.uid, s.account.token, gmailCompletionAttempt).then(() => {
      if (!active) return
      clearGmailCompletion()
      setGmailPrompt('connected')
      window.dispatchEvent(new Event('kakeibo:gmail-connected'))
    }).catch((error) => {
      if (!active) return
      setGmailCompletion('error')
      setGmailCompletionError(error instanceof Error ? error.message : 'Gmail接続を完了できませんでした')
    })
    return () => { active = false }
  }, [s.account?.uid, s.account?.token, gmailCompletionAttempt])

  const gmailCompletionBanner = gmailCompletion && <Alert severity={gmailCompletion === 'error' ? 'warning' : 'info'} sx={{ m: 2 }}>
    {gmailCompletion === 'waiting' ? 'Gmail接続の本人確認が残っています。連携を開始した家計簿アカウントでログインしてください。' : gmailCompletion === 'working' ? '本人確認を行い、Gmail接続を完了しています…' : `${gmailCompletionError} 連携を開始した家計簿アカウントか確認してください。期限切れの場合は設定から接続をやり直してください。`}
    {gmailCompletion === 'error' && <MuiButton color="inherit" onClick={() => setGmailCompletionAttempt((value) => value + 1)}>再試行</MuiButton>}
    {gmailCompletion !== 'working' && <MuiButton color="inherit" onClick={clearGmailCompletion}>後で設定からやり直す</MuiButton>}
  </Alert>

  useEffect(() => {
    if (!s.message) return
    const timer = setTimeout(s.clearMessage, s.message.action ? 10_000 : 2800)
    return () => clearTimeout(timer)
  }, [s.message, s.clearMessage])

  useEffect(() => {
    clearAppShortcutFromUrl()
    const url = new URL(window.location.href)
    if (url.searchParams.has('gmail') && url.searchParams.get('gmail') !== 'complete') {
      url.searchParams.delete('gmail')
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
    const receive = (event: MessageEvent) => {
      if (event.data?.type === 'GMAIL_CANDIDATES') setGmailPrompt('candidates')
    }
    navigator.serviceWorker?.addEventListener('message', receive)
    return () => navigator.serviceWorker?.removeEventListener('message', receive)
  }, [])

  useEffect(() => {
    if (MAIN_TABS.includes(tab as MainTab)) localStorage.setItem(LAST_TAB_KEY, tab)
  }, [tab])

  const backEnabled = s.hasEntered && !socialCallback
  useEffect(() => {
    if (backEnabled && import.meta.env.PROD && !isHybridNative()) return prefetchScreenAssets()
  }, [backEnabled])
  useEffect(() => {
    if (!backEnabled) {
      backNavigation.current?.release()
      backNavigation.current = null
      setExitHint(false)
      return
    }
    const controller = createBackNavigation({
      history: window.history,
      clock: { setTimeout: (callback, delay) => window.setTimeout(callback, delay), clearTimeout: (id) => window.clearTimeout(id) },
      isHome: () => currentTab.current === 'home',
      goBackWithinScreen,
      goHome: () => {
        currentTab.current = 'home'
        setEditDraft(null)
        setNativeImport(null)
        setGmailImport(null)
        setTab('home')
      },
      showExitHint: setExitHint,
    })
    backNavigation.current = controller
    window.addEventListener('popstate', controller.onPopState)
    const resume = (event: PageTransitionEvent) => { if (event.persisted) controller.resume() }
    window.addEventListener('pageshow', resume)
    controller.start()
    return () => {
      window.removeEventListener('popstate', controller.onPopState)
      window.removeEventListener('pageshow', resume)
      controller.stop()
    }
  }, [backEnabled, goBackWithinScreen])

  useEffect(() => { backNavigation.current?.screenChanged() }, [tab])

  useEffect(() => {
    const url = new URL(location.href)
    if (url.searchParams.get('native_manage') === '1') sessionStorage.setItem('kakeibo:native-manage', '1')
    if (!s.hasEntered || sessionStorage.getItem('kakeibo:native-manage') !== '1') return
    sessionStorage.removeItem('kakeibo:native-manage')
    url.searchParams.delete('native_manage')
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
    setSettingsPageRequest({ section: 'integrations', revision: Date.now() })
    setSettingsReturnTab('home'); setTab('settings')
  }, [s.hasEntered])

  useEffect(() => {
    const open = (event: Event) => {
      const shortcut = (event as CustomEvent<string>).detail
      if (shortcut === 'add-expense') {
        setNativeImport(null)
        setGmailImport(null)
        setEditDraft(emptyDraft())
        setAddDraftRevision((revision) => revision + 1)
        setAddReturnTab('home')
        setTab('add')
      }
      else if (shortcut === 'withdrawals') setTab('payments')
    }
    window.addEventListener('kakeibo:native-shortcut', open)
    return () => window.removeEventListener('kakeibo:native-shortcut', open)
  }, [])

  if (socialCallback === 'complete' || socialCallback === 'error') {
    return <><SocialCallbackScreen failed={socialCallback === 'error'} onDone={(linked) => {
      const url = new URL(window.location.href)
      url.searchParams.delete('social')
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
      setSocialCallback(null)
      if (linked) setTab('settings')
    }} />{s.message && <Toast text={s.message.text} kind={s.message.kind} onDone={s.clearMessage} />}</>
  }

  if (!s.hasEntered) {
    return (
      <>
        {gmailCompletionBanner}
        <AuthScreen />
        {s.message && (
          <Toast
            text={s.message.text}
            kind={s.message.kind}
            action={s.message.action}
            onDone={s.clearMessage}
          />
        )}
      </>
    )
  }

  const backParent = tab === 'add'
    ? tabLabel(addReturnTab)
    : sectionParentLabel ?? (tab === 'settings'
      ? settingsReturnTab === 'add' ? '入力画面' : tabLabel(settingsReturnTab)
      : null)
  const screenTitle = tab === 'add'
    ? entryTitle || (editDraft?.editingId ? '編集' : editDraft?.type === TYPE_EXPENSE ? '支出を入力' : editDraft?.type === TYPE_INCOME ? '収入を入力' : '記録する')
    : tab === 'settings' ? '設定' : tabLabel(tab)
  const activeMainTab = tab === 'add' || tab === 'settings' ? null : tab
  const Title = tab === 'home' || tab === 'add' ? 'h1' : 'span'

  return (
    <IonApp className="kakeibo-app" data-theme={resolvedMode} data-screen={tab}>
      <IonHeader className="kakeibo-header">
        <IonToolbar>
          <div className="kakeibo-toolbar">
            {backParent && <IonButtons>
              <IonButton aria-label={`${backParent}に戻る`} onClick={goBackWithinScreen}>
                <IonIcon slot="icon-only" icon={arrowBack} aria-hidden="true" />
              </IonButton>
            </IonButtons>}
            <Title className="kakeibo-toolbar-title">{screenTitle}</Title>
            <div className="kakeibo-toolbar-actions">
              {s.loggedIn ? <span className="kakeibo-sync" role="status">
                {s.syncing
                  ? '同期中…'
                  : s.syncError && s.hasPendingChanges
                    ? '未同期（接続待ち）'
                    : s.hasPendingChanges
                      ? '未同期'
                      : ''}
              </span> : tab !== 'add' && <IonButton fill="clear" onClick={() => openSettings('data')} className="kakeibo-storage-button">
                この端末に保存
              </IonButton>}
              {activeMainTab && <IonButtons>
                <IonButton aria-label="設定を開く" onClick={() => openSettings()}>
                  <IonIcon slot="icon-only" icon={settingsOutline} aria-hidden="true" />
                </IonButton>
              </IonButtons>}
            </div>
          </div>
        </IonToolbar>
      </IonHeader>

      <main className="kakeibo-content" ref={content}>
        <div className="kakeibo-content-inner">
          {gmailCompletionBanner}
          <Suspense fallback={
            <Box role="status" aria-label="画面を読み込み中" sx={{ px: { xs: 2.5, sm: 4 }, pt: 3 }}>
              <Skeleton animation={false} variant="rounded" height={54} sx={{ mb: 2, borderRadius: '24px' }} />
              <Skeleton animation={false} variant="rounded" height={144} sx={{ borderRadius: '24px' }} />
            </Box>
          }>
            {tab === 'home' && <HomeScreen onAddExpense={() => openEntry('home', true)} />}
            {tab === 'planning' && <PlanningScreen />}
            {tab === 'list' && (
              <ListScreen
                onAddExpense={() => openEntry('list', true)}
                onEdit={(draft) => {
                  setNativeImport(null)
                  setGmailImport(null)
                  setEditDraft(draft)
                  setAddReturnTab('list')
                  setTab('add')
                }}
                onDuplicate={(draft) => {
                  setNativeImport(null)
                  setGmailImport(null)
                  setEditDraft(draft)
                  setAddReturnTab('list')
                  setTab('add')
                }}
              />
            )}
            {tab === 'add' && (
              <AddScreen
                key={`${s.account?.uid ?? 'offline'}:${editDraft?.editingId ?? 'new'}:${addDraftRevision}`}
                initial={editDraft}
                onDiscard={closeEntry}
                onTitleChange={setEntryTitle}
                importKey={gmailImport ? `gmail:${gmailImport.id}` : nativeImport ? `native:${nativeImport.id}` : undefined}
                gmailFocusRequest={gmailFocusRequest ? { id: gmailFocusRequest, complete: () => setGmailFocusRequest(0) } : undefined}
                onGmailImport={(draft, gmailCandidateId) => {
                  setGmailFocusRequest(0)
                  setEditDraft(draft)
                  setNativeImport(null)
                  setGmailImport(s.account?.uid ? { id: gmailCandidateId, source: draft.source, owner: s.account.uid } : null)
                  setAddDraftRevision((revision) => revision + 1)
                }}
                onDone={(source, expenseId) => {
                  if (nativeImport && nativeImport.source === source && nativeImport.owner === (s.account?.uid ?? 'offline')) {
                    // Remove a pending notification only after an expense was actually saved.
                    void nativeNotificationCommand('ack', { ids: [nativeImport.id] }).catch(() => setNativeAckError(true))
                  }
                  if (gmailImport && gmailImport.source === source && gmailImport.owner === s.account?.uid && s.account?.token) {
                    void gmailCandidateAction(s.account, gmailImport.id, 'imported', expenseId).catch(() => setGmailAckError(true))
                  }
                  closeEntry()
                }}
              />
            )}
            {tab === 'payments' && <PaymentsScreen onParentChange={setSectionParentLabel} />}
            {tab === 'split' && <SplitScreen onParentChange={setSectionParentLabel} />}
            {tab === 'settings' && <SettingsScreen requestedSection={settingsPageRequest.section} requestRevision={settingsPageRequest.revision} onParentChange={setSectionParentLabel} onImport={(draft, eventId, gmailCandidateId) => {
              setEditDraft(draft)
              setNativeImport(eventId ? { id: eventId, source: draft.source, owner: s.account?.uid ?? 'offline' } : null)
              setGmailImport(gmailCandidateId && s.account?.uid ? { id: gmailCandidateId, source: draft.source, owner: s.account.uid } : null)
              setAddDraftRevision((revision) => revision + 1)
              setAddReturnTab(settingsReturnTab === 'add' ? lastTab : settingsReturnTab)
              setTab('add')
            }} onOpenGmailCandidates={openGmailCandidates} />}
          </Suspense>
        </div>
      </main>

      {tab !== 'add' && (
        <nav className="kakeibo-navigation" aria-label="家計簿のメニュー">
          <div className="kakeibo-navigation-inner">
            <IonTabBar aria-label="画面を切り替える">
              {TABS.map(({ key, label, icon }) => (
                <IonTabButton key={key} tab={key} selected={tab === key} onClick={() => setTab(key)}>
                  <IonIcon icon={icon} aria-hidden="true" />
                  <IonLabel>{label}</IonLabel>
                </IonTabButton>
              ))}
            </IonTabBar>
            {activeMainTab && <IonFab className="kakeibo-add">
              <IonFabButton aria-label="収入・支出を追加" onClick={() => openEntry(activeMainTab)}>
                <IonIcon icon={add} aria-hidden="true" />
              </IonFabButton>
            </IonFab>}
          </div>
        </nav>
      )}

      {s.message && (
        <Toast text={s.message.text} kind={s.message.kind} action={s.message.action} onDone={s.clearMessage} />
      )}
      <Snackbar
        open={!!gmailPrompt}
        message={gmailPrompt === 'connected' ? 'Gmailを接続しました。設定で自動確認を確認できます。' : gmailPrompt === 'error' ? 'Gmailの接続を完了できませんでした。設定で確認してください。' : 'Gmailの明細候補があります。追加画面で確認できます。'}
        action={<MuiButton color="inherit" onClick={gmailPrompt === 'candidates' ? openGmailCandidates : () => { openSettings('integrations'); setGmailPrompt(null) }}>{gmailPrompt === 'candidates' ? tab === 'add' ? '候補まで移動' : '追加画面で確認' : '設定を確認'}</MuiButton>}
        autoHideDuration={12000}
        onClose={() => setGmailPrompt(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      />
      <Snackbar
        open={gmailAckError}
        message="記録は保存しました。Gmail候補の処理済み更新だけに失敗しました。追加画面で候補を更新してください。"
        action={<MuiButton color="inherit" onClick={openGmailCandidates}>候補を確認</MuiButton>}
        autoHideDuration={10000}
        onClose={() => setGmailAckError(false)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      />
      <Snackbar
        open={gmailCandidateEditHint}
        message="編集中の明細を保存するか閉じてから、＋で新しい記録を開いて候補を確認してください。"
        autoHideDuration={9000}
        onClose={() => setGmailCandidateEditHint(false)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      />
      <Snackbar
        open={nativeAckError}
        message="記録は保存しました。保留通知の除外だけに失敗したため、設定で確認してください。"
        autoHideDuration={8000}
        onClose={() => setNativeAckError(false)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      />
      <Snackbar
        open={exitHint}
        message="もう一度戻ると終了します"
        autoHideDuration={BACK_EXIT_WINDOW_MS}
        transitionDuration={0}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ bottom: 'calc(6.5rem + env(safe-area-inset-bottom))', zIndex: (theme) => theme.zIndex.snackbar + 1 }}
      />
    </IonApp>
  )
}
