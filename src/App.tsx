import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { IonApp, IonButton, IonButtons, IonHeader, IonIcon, IonLabel, IonSkeletonText, IonSpinner, IonTabBar, IonTabButton, IonToast, IonToolbar } from '@ionic/react'
import { add, arrowBack, calendar, calendarOutline, close, home, homeOutline, mailOutline, wallet, walletOutline, list, listOutline, peopleOutline, pieChartOutline, refreshOutline, settingsOutline } from 'ionicons/icons'
import { Notice, Toast } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { AuthScreen } from './screens/AuthScreen'
import { SocialCallbackScreen } from './screens/SocialCallbackScreen'
import { clearAppShortcutFromUrl, parseAppShortcut } from './shortcuts'
import { emptyDraft, useStore, type ExpenseDraft } from './store'
import { TYPE_EXPENSE, TYPE_INCOME, now } from './types'
import { useAppTheme } from './theme'
import { BACK_EXIT_WINDOW_MS, createBackNavigation } from './backNavigation'
import { requestSectionBack } from './sectionNavigation'
import { socialOutcome } from './socialCallback'
import { isAndroidNative, nativeNotificationCommand } from './native/notifications'
import { createGmailCompletion, GMAIL_COMPLETION_KEY, gmailCandidateAction, gmailCompletionPending, gmailOpenReason, type GmailOpenReason } from './imports/gmail'
import { prefetchScreenAssets } from './screenPrefetch'
import { usePullToRefresh } from './pullToRefresh'
import { isHybridNative, isHybridAndroid, KakeiboDevice } from './native/runtime'

const AddScreen = lazy(() => import('./screens/AddScreen').then((module) => ({ default: module.AddScreen })))
const HomeScreen = lazy(() => import('./screens/HomeScreen').then((module) => ({ default: module.HomeScreen })))
const ListScreen = lazy(() => import('./screens/ListScreen').then((module) => ({ default: module.ListScreen })))
const PaymentsScreen = lazy(() => import('./screens/PaymentsScreen').then((module) => ({ default: module.PaymentsScreen })))
const ScheduleScreen = lazy(() => import('./screens/ScheduleScreen').then((module) => ({ default: module.ScheduleScreen })))
const PlanningScreen = lazy(() => import('./screens/PlanningScreen').then((module) => ({ default: module.PlanningScreen })))
const SettingsScreen = lazy(() => import('./screens/SettingsScreen').then((module) => ({ default: module.SettingsScreen })))
const SplitScreen = lazy(() => import('./screens/SplitScreen').then((module) => ({ default: module.SplitScreen })))

type Tab = 'schedule' | 'home' | 'planning' | 'list' | 'add' | 'payments' | 'split' | 'settings'
type MainTab = Exclude<Tab, 'add' | 'settings'>
type SettingsDestination = 'index' | 'integrations' | 'data'

const LAST_TAB_KEY = 'kakeibo:last-main-tab'
const MAIN_TABS: MainTab[] = ['home', 'schedule', 'planning', 'list', 'payments', 'split']

const readLastTab = (): MainTab => {
  const saved = localStorage.getItem(LAST_TAB_KEY)
  return MAIN_TABS.includes(saved as MainTab) ? (saved as MainTab) : 'home'
}

const TABS = [
  { key: 'home', label: '今日', icon: homeOutline, selectedIcon: home },
  { key: 'list', label: '履歴', icon: listOutline, selectedIcon: list },
  { key: 'schedule', label: '予定', icon: calendarOutline, selectedIcon: calendar },
  { key: 'payments', label: '財布', icon: walletOutline, selectedIcon: wallet },
  { key: 'planning', label: '予算', icon: pieChartOutline },
  { key: 'split', label: '割り勘', icon: peopleOutline },
] satisfies { key: MainTab; label: string; icon: string; selectedIcon?: string }[]
const MOBILE_TABS = TABS.slice(0, 4)

const tabLabel = (tab: MainTab) => TABS.find(({ key }) => key === tab)?.label

export default function App() {
  const s = useStore()
  const { resolvedMode } = useAppTheme()
  const [socialCallback, setSocialCallback] = useState(() => socialOutcome(window.location.search))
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
  const hasTabBar = s.hasEntered && socialCallback !== 'complete' && socialCallback !== 'error' && tab !== 'add'
  useLayoutEffect(() => {
    const root = document.documentElement
    root.toggleAttribute('data-ledger-tabs', hasTabBar)
    const mode = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)')
    // Older iOS releases expose Home Screen launches through navigator.standalone.
    const updateMode = () => root.toggleAttribute('data-standalone-web',
      mode.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
    updateMode()
    mode.addEventListener('change', updateMode)
    return () => {
      mode.removeEventListener('change', updateMode)
      root.removeAttribute('data-ledger-tabs')
      root.removeAttribute('data-standalone-web')
    }
  }, [hasTabBar])
  useEffect(() => {
    const themeColor = document.querySelector('#theme-color')
    const standalone = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)')
    const compact = window.matchMedia('(width < 1024px)')
    const androidWeb = /Android/i.test(navigator.userAgent) && !isAndroidNative()
    const update = () => {
      const navigation = document.querySelector('.kakeibo-navigation')
      // When Chrome reserves its own bottom bar, it can use theme-color.
      // In edge-to-edge mode the page already paints directly under it.
      const chromeOwnsBottom = androidWeb && standalone.matches && compact.matches &&
        hasTabBar && navigation && parseFloat(getComputedStyle(navigation).paddingBottom) === 0
      const root = getComputedStyle(document.documentElement)
      const color = root.getPropertyValue(chromeOwnsBottom ? '--kakeibo-surface' : '--kakeibo-page-bg')
      themeColor?.setAttribute('content', color.trim())
    }
    update()
    if (!androidWeb) return
    standalone.addEventListener('change', update)
    compact.addEventListener('change', update)
    window.addEventListener('resize', update)
    return () => {
      standalone.removeEventListener('change', update)
      compact.removeEventListener('change', update)
      window.removeEventListener('resize', update)
    }
  }, [hasTabBar, resolvedMode])
  useEffect(() => {
    if (!isAndroidNative()) return
    const desktop = window.matchMedia('(min-width: 1024px)')
    const update = () => {
      void nativeNotificationCommand('appearance', {
        dark: resolvedMode === 'dark',
        navigationSurface: hasTabBar && !desktop.matches,
      }).catch(() => { /* Older Android builds keep their system colors. */ })
    }
    update()
    desktop.addEventListener('change', update)
    return () => desktop.removeEventListener('change', update)
  }, [hasTabBar, resolvedMode])
  const [settingsReturnTab, setSettingsReturnTab] = useState<Exclude<Tab, 'settings'>>(shortcutDraft ? lastTab : initialTab)
  const [sectionOrigin, setSectionOrigin] = useState<'home' | 'schedule' | null>('schedule')
  const sectionOriginRef = useRef(sectionOrigin)
  sectionOriginRef.current = sectionOrigin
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
    if ((currentTab.current === 'planning' || currentTab.current === 'split') && sectionOriginRef.current) {
      setTab(sectionOriginRef.current)
      return true
    }
    if (currentTab.current !== 'settings') return false
    setTab(settingsReturnTabRef.current)
    return true
  }, [closeEntry])
  const content = useRef<HTMLElement>(null)
  const { syncNow } = s
  const refresh = useCallback(() => syncNow(true), [syncNow])
  const pull = usePullToRefresh(content, s.loggedIn && tab !== 'add', refresh)
  const listOffset = useRef(0)
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = tab === 'list' ? listOffset.current : 0
    if (tab !== 'list' && tab !== 'add') listOffset.current = 0
  }, [tab])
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
    s.clearMessage()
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

  const openGmailCandidates = useCallback(() => {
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
  }, [editDraft?.editingId, tab, settingsReturnTab, lastTab])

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

  const gmailCompletionBanner = gmailCompletion && <Notice tone={gmailCompletion === 'error' ? 'warning' : 'info'} sx={{ m: 2 }}>
    {gmailCompletion === 'waiting' ? 'Gmail接続の本人確認が残っています。連携を開始した家計簿アカウントでログインしてください。' : gmailCompletion === 'working' ? '本人確認を行い、Gmail接続を完了しています…' : `${gmailCompletionError} 連携を開始した家計簿アカウントか確認してください。期限切れの場合は設定から接続をやり直してください。`}
    {gmailCompletion === 'error' && <IonButton fill="clear" onClick={() => setGmailCompletionAttempt((value) => value + 1)}>再試行</IonButton>}
    {gmailCompletion !== 'working' && <IonButton fill="clear" onClick={clearGmailCompletion}>後で設定からやり直す</IonButton>}
  </Notice>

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
      else if (shortcut === 'gmail-candidates' && s.account?.uid) openGmailCandidates()
    }
    window.addEventListener('kakeibo:native-shortcut', open)
    return () => window.removeEventListener('kakeibo:native-shortcut', open)
  }, [openGmailCandidates, s.account?.uid])

  if (socialCallback) {
    return <><SocialCallbackScreen outcome={socialCallback} onDone={(linked) => {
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

  const editEntry = (origin: MainTab, draft: ExpenseDraft) => {
    s.clearMessage()
    if (origin === 'list') listOffset.current = content.current?.scrollTop ?? 0
    setNativeImport(null)
    setGmailImport(null)
    setEditDraft(draft)
    setAddReturnTab(origin)
    setTab('add')
  }
  const openPage = (page: 'planning' | 'split', origin: 'home' | 'schedule') => {
    setSectionOrigin(origin)
    setTab(page)
  }
  const scheduleActions = (origin: 'home' | 'schedule') => ({
    onSplit: () => openPage('split', origin),
    onPlanning: (year: number, month: number) => {
      s.selectMonth(year, month)
      openPage('planning', origin)
    },
    onWallet: () => setTab('payments'),
  })
  const syncLabel = s.syncing ? '同期中…' : s.syncError
    ? s.syncProblem ? '同期できない記録あり' : s.hasPendingChanges ? '未同期（接続待ち）' : '同期を確認'
    : s.hasPendingChanges ? '未同期' : ''
  const syncStatus = s.loggedIn ? syncLabel && <button type="button" disabled={s.syncing} className="kakeibo-sync"
    onClick={() => void s.syncNow(true)} aria-label={s.syncing ? syncLabel : `${syncLabel}・同期を再試行`}>
    <span role="status">{syncLabel}</span>
  </button> : tab !== 'add' && <button type="button" onClick={() => openSettings('data')} className="kakeibo-storage-button">
    この端末に保存
  </button>
  const backParent = tab === 'add'
    ? tabLabel(addReturnTab)
    : sectionParentLabel ?? (tab === 'settings'
      ? settingsReturnTab === 'add' ? '入力画面' : tabLabel(settingsReturnTab)
      : (tab === 'planning' || tab === 'split') && sectionOrigin ? tabLabel(sectionOrigin) : null)
  const screenTitle = tab === 'add'
    ? entryTitle || (editDraft?.editingId ? '編集' : editDraft?.type === TYPE_EXPENSE ? '支出を入力' : editDraft?.type === TYPE_INCOME ? '収入を入力' : '記録する')
    : tab === 'settings' ? '設定' : tabLabel(tab)
  const activeMainTab = tab === 'add' || tab === 'settings' ? null : tab
  const Title = tab === 'add' ? 'h1' : 'span'

  return (
    <IonApp className="kakeibo-app" data-theme={resolvedMode} data-screen={tab} data-subpage={backParent ? '' : undefined}>
      {tab !== 'home' && <IonHeader className="kakeibo-header">
        <IonToolbar>
          <div className="kakeibo-toolbar">
            {backParent && <IonButtons>
              <IonButton aria-label={`${backParent}に戻る`} onClick={goBackWithinScreen}>
                <IonIcon slot="icon-only" icon={tab === 'add' ? close : arrowBack} aria-hidden="true" />
              </IonButton>
            </IonButtons>}
            <Title className="kakeibo-toolbar-title">{screenTitle}</Title>
            <div className="kakeibo-toolbar-actions">
              {syncStatus}
              {activeMainTab && <IonButtons>
                <IonButton aria-label="設定を開く" onClick={() => openSettings()}>
                  <IonIcon slot="icon-only" icon={settingsOutline} aria-hidden="true" />
                </IonButton>
              </IonButtons>}
            </div>
          </div>
        </IonToolbar>
      </IonHeader>}

      <main className="kakeibo-content" ref={content}>
        {pull.offset > 0 && <div className="kakeibo-pull" data-ready={pull.ready || undefined} role={pull.refreshing ? 'status' : undefined}
          style={{ transform: `translate(-50%, ${pull.offset}px)` }}>
          {pull.refreshing ? <IonSpinner name="crescent" aria-hidden="true" /> : <IonIcon icon={refreshOutline} aria-hidden="true" />}
          <span>{pull.refreshing ? '同期中…' : pull.ready ? '離すと更新' : '引っ張って更新'}</span>
        </div>}
        <div className="kakeibo-content-inner">
          {gmailCompletionBanner}
          <ErrorBoundary resetKey={tab}><Suspense fallback={
            <div role="status" aria-label="画面を読み込み中" className="kakeibo-loading">
              <IonSkeletonText />
              <IonSkeletonText />
            </div>
          }>
            {tab === 'home' && <HomeScreen {...scheduleActions('home')}
              syncStatus={syncStatus}
              onSettings={() => openSettings()}
              onCandidates={openGmailCandidates}
              onHistory={() => setTab('list')}
              onSchedule={() => setTab('schedule')}
              onEdit={(draft) => editEntry('home', draft)}
              onAddExpense={() => openEntry('home', true)} />}
            {tab === 'schedule' && <ScheduleScreen {...scheduleActions('schedule')} />}
            {tab === 'planning' && <PlanningScreen />}
            {(tab === 'list' || (tab === 'add' && addReturnTab === 'list')) && (
              <div key={s.account?.uid ?? 'offline'} hidden={tab !== 'list'}>
                <ListScreen
                  onAddExpense={() => openEntry('list', true)}
                  onEdit={(draft) => editEntry('list', draft)}
                  onDuplicate={(draft) => editEntry('list', draft)}
                />
              </div>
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
                  if (isHybridAndroid()) void KakeiboDevice.confirmEntry().catch(() => { /* Optional touch feedback. */ })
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
          </Suspense></ErrorBoundary>
        </div>
      </main>

      {tab !== 'add' && (
        <nav id="kakeibo-toast-anchor" className="kakeibo-navigation" aria-label="家計簿のメニュー">
          <div className="ledger-sidebar">
            <div className="ledger-wordmark">
              <svg width="36" height="28" viewBox="0 0 36 28" aria-hidden="true">
                <path fill="#6495f5" d="M0 26 13 5l6 7L25 1l11 25z"/>
                <path fill="#a7c6ff" d="m0 26 13-21 6 7zM16 21 25 1l11 25z"/>
                <path fill="#416ac7" d="m0 26 19-14-3 9 20 5z"/>
              </svg>Kakeibow
            </div>
            <button type="button" className="ledger-sidebar-add" onClick={() => openEntry(activeMainTab ?? lastTab)}>
              <IonIcon icon={add} aria-hidden="true" />記録する
            </button>
            {TABS.map(({ key, label, icon }) => <button type="button" key={key}
              aria-current={tab === key ? 'page' : undefined} onClick={() => { setSectionOrigin(null); setTab(key) }}>
              <IonIcon icon={icon} aria-hidden="true" />{label}
            </button>)}
            {s.loggedIn && <button type="button" onClick={openGmailCandidates}>
              <IonIcon icon={mailOutline} aria-hidden="true" />明細候補
            </button>}
            <button type="button" aria-current={tab === 'settings' ? 'page' : undefined}
              className="ledger-sidebar-settings" onClick={() => openSettings()}>
              <IonIcon icon={settingsOutline} aria-hidden="true" />設定
            </button>
          </div>
          <div className="kakeibo-navigation-inner">
            <IonTabBar aria-label="画面を切り替える">
              {MOBILE_TABS.map(({ key, label, icon, selectedIcon }) => {
                const selected = tab === key || (key === (sectionOrigin ?? 'schedule') && (tab === 'planning' || tab === 'split'))
                return <IonTabButton key={key} tab={key} selected={selected} onClick={() => setTab(key)}>
                  <IonIcon icon={selected ? selectedIcon ?? icon : icon} aria-hidden="true" />
                  <IonLabel>{label}</IonLabel>
                </IonTabButton>
              })}
            </IonTabBar>
            <button type="button" className="kakeibo-add" aria-label="収入・支出を追加"
              onClick={() => openEntry(activeMainTab ?? lastTab)}>
              <IonIcon icon={add} aria-hidden="true" />
            </button>
          </div>
        </nav>
      )}

      {s.message && (
        <Toast text={s.message.text} kind={s.message.kind} action={s.message.action} onDone={s.clearMessage} />
      )}
      <IonToast
        isOpen={!!gmailPrompt}
        position="top"
        message={gmailPrompt === 'connected' ? 'Gmailを接続しました。設定で自動確認を確認できます。' : gmailPrompt === 'error' ? 'Gmailの接続を完了できませんでした。設定で確認してください。' : 'Gmailの明細候補があります。追加画面で確認できます。'}
        buttons={[{ text: gmailPrompt === 'candidates' ? tab === 'add' ? '候補まで移動' : '追加画面で確認' : '設定を確認', handler: gmailPrompt === 'candidates' ? openGmailCandidates : () => { openSettings('integrations'); setGmailPrompt(null) } }]}
        duration={12000}
        onDidDismiss={() => setGmailPrompt(null)}
      />
      <IonToast
        isOpen={gmailAckError}
        position="top"
        message="記録は保存しました。Gmail候補の処理済み更新だけに失敗しました。追加画面で候補を更新してください。"
        buttons={[{ text: '候補を確認', handler: openGmailCandidates }]}
        duration={10000}
        onDidDismiss={() => setGmailAckError(false)}
      />
      <IonToast
        isOpen={gmailCandidateEditHint}
        position="top"
        message="編集中の明細を保存するか閉じてから、＋で新しい記録を開いて候補を確認してください。"
        duration={9000}
        onDidDismiss={() => setGmailCandidateEditHint(false)}
      />
      <IonToast
        isOpen={nativeAckError}
        position="top"
        message="記録は保存しました。保留通知の除外だけに失敗したため、設定で確認してください。"
        duration={8000}
        onDidDismiss={() => setNativeAckError(false)}
      />
      <IonToast
        isOpen={exitHint}
        className="ledger-toast"
        positionAnchor="kakeibo-toast-anchor"
        message="もう一度戻ると終了します"
        duration={BACK_EXIT_WINDOW_MS}
        animated={false}
      />
    </IonApp>
  )
}
