import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ApiError,
  apiUpgradeSession,
  apiReadProfile,
  apiRequestCurrentEmailVerification,
  apiConfirmCurrentEmailVerification,
  apiInviteMember,
  apiInvitationAction,
  apiReadReceipt,
  apiSync,
  type OcrResult,
} from './api'
import { applySyncChanges, readSyncSnapshot } from './sync/local'
import { exchangeChanges } from './sync/delta'
import { reuseUnchangedRows } from './sync/records'
import { syncRetryDelay } from './sync/retry'
import { memberBalances, monthlySummary } from './domain/ledger'
import { postAutomaticRecurring } from './domain/planningPersistence'
import {
  saveCashAccount as persistCashAccount,
  saveTransfer as persistTransfer,
  saveRefund as persistRefund,
} from './finance/persistence'
import { type BackupPreview } from './finance/backup'
import { refundAdjustments } from './finance/ledger'
export type { ExpenseDraft, DraftSplit } from './entries/draft'
export * from './store/contract'
import type { Store } from './store/contract'
import { LS_OFFLINE, type StoreContext } from './store/context'
import { useAccountActions } from './store/useAccountActions'
import { useLedgerActions } from './store/useLedgerActions'
import { usePaymentActions } from './store/usePaymentActions'
import { usePlanningActions } from './store/usePlanningActions'
import { matchesAccountProfileSnapshot, type AccountProfileSnapshot } from './accountProfile'
import {
  ACCOUNT_KEY as LS_ACCOUNT,
  pageIsCurrent,
  pageMatches,
  pageSetting,
  pageSyncProgress,
  readAccount,
  restartLedgerPage,
} from './ledgerSession'
import {
  activeCategories,
  activeBudgets,
  activeCardStatements,
  activeExpenses,
  activeMembers,
  activePaymentMethods,
  activePrepaidCharges,
  activeRecurringTemplates,
  activeSettlements,
  activeSplits,
  db,
  dedupeCategories,
  seedCategoriesIfEmpty,
  releaseUntouchedDefaultMethods,
  seedPaymentMethodsIfEmpty,
} from './db'
import { computeCardWithdrawals, computePrepaidBalances } from './payments'
import {
  type Account,
  type CashAccount,
  type AccountTransfer,
  type ExpenseRefund,
  type SplitInvitation,
  type Budget,
  type CardStatement,
  type Category,
  type Debt,
  type Expense,
  type ExpenseSplit,
  type Member,
  type PaymentMethod,
  type PrepaidCharge,
  type RecurringTemplate,
  type Settlement,
} from './types'


const Ctx = createContext<Store | null>(null)

export const useStore = () => {
  const v = useContext(Ctx)
  if (!v) throw new Error('StoreProvider がありません')
  return v
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [loggingOut, setLoggingOut] = useState(false)
  const logoutStarted = useRef(false)
  const LS_LAST_SYNC = pageSetting('lastSync')
  const LS_DIRTY = pageSetting('syncPending')
  const [cashAccounts, setCashAccounts] = useState<CashAccount[]>([])
  const [accountTransfers, setAccountTransfers] = useState<AccountTransfer[]>([])
  const [expenseRefunds, setExpenseRefunds] = useState<ExpenseRefund[]>([])
  const [invitations, setInvitations] = useState<SplitInvitation[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [splits, setSplits] = useState<ExpenseSplit[]>([])
  const [settlements, setSettlements] = useState<Settlement[]>([])
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([])
  const [prepaidCharges, setPrepaidCharges] = useState<PrepaidCharge[]>([])
  const [recurringTemplates, setRecurringTemplates] = useState<RecurringTemplate[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [cardStatements, setCardStatements] = useState<CardStatement[]>([])
  const [debts, setDebts] = useState<Debt[]>([])
  const [settlementOwner, setSettlementOwner] = useState<string>()
  const verifiedSettlementOwner = useRef<string | undefined>(undefined)
  const clearLedgerView = useCallback(() => {
    verifiedSettlementOwner.current = undefined
    setSettlementOwner(undefined)
    setCashAccounts([])
    setAccountTransfers([])
    setExpenseRefunds([])
    setInvitations([])
    setExpenses([])
    setMembers([])
    setCategories([])
    setSplits([])
    setSettlements([])
    setPaymentMethods([])
    setPrepaidCharges([])
    setRecurringTemplates([])
    setBudgets([])
    setCardStatements([])
    setDebts([])
  }, [])

  const today = new Date()
  const [month, setMonth] = useState({
    year: today.getFullYear(),
    month: today.getMonth() + 1,
  })

  const [account, setAccount] = useState<Account | null>(readAccount)
  useEffect(() => { setInvitations([]) }, [account?.uid])
  const [offlineMode, setOfflineMode] = useState(
    () => localStorage.getItem(LS_OFFLINE) === '1' && pageMatches(null),
  )
  const [lastSync, setLastSync] = useState(() =>
    Number(localStorage.getItem(LS_LAST_SYNC) ?? 0),
  )
  const [syncing, setSyncing] = useState(false)
  const [hasPendingChanges, setHasPendingChanges] = useState(
    () => localStorage.getItem(LS_DIRTY) === '1',
  )
  const [syncError, setSyncError] = useState(false)
  const [syncProblem, setSyncProblem] = useState('')
  const [message, setMessage] = useState<Store['message']>(null)

  const syncingRef = useRef(false)
  const pendingSyncRef = useRef(false)
  const changeVersionRef = useRef(0)
  const sessionEpoch = useRef(0)
  const profileRefreshSequence = useRef(0)

  const notify = useCallback(
    (text: string, kind: 'ok' | 'error' = 'ok') => setMessage({ text, kind }),
    [],
  )
  const clearMessage = useCallback(() => setMessage(null), [])

  const mergeProfileForSession = useCallback((token: string, uid: string, epoch: number, profile: Partial<Account>, snapshot?: AccountProfileSnapshot) => {
    if (sessionEpoch.current !== epoch) return false
    const current = readAccount()
    if (!current || current.uid !== uid || current.token !== token) return false
    if (snapshot && !matchesAccountProfileSnapshot(current, snapshot)) return false
    const updated: Account = { ...current, ...profile, uid: current.uid, token: current.token }
    localStorage.setItem(LS_ACCOUNT, JSON.stringify(updated))
    setAccount(updated)
    return true
  }, [])

  const refreshAccountProfile = useCallback(async () => {
    const owner = readAccount()
    if (!owner?.token) return
    const epoch = sessionEpoch.current
    const sequence = ++profileRefreshSequence.current
    const snapshot: AccountProfileSnapshot = {
      uid: owner.uid,
      token: owner.token,
      nickname: owner.nickname,
      email: owner.email,
      avatarDataUrl: owner.avatarDataUrl ?? '',
    }
    try {
      const profile = await apiReadProfile(owner.token)
      if (profileRefreshSequence.current !== sequence) return
      mergeProfileForSession(owner.token, owner.uid, epoch, profile, snapshot)
    } catch {
      // Settings remains usable when the profile endpoint is temporarily unavailable.
    }
  }, [mergeProfileForSession])

  const requestCurrentEmailVerification = useCallback(async () => {
    const owner = readAccount()
    if (!owner?.token) return null
    const epoch = sessionEpoch.current
    const challenge = await apiRequestCurrentEmailVerification(owner.token)
    const current = readAccount()
    return sessionEpoch.current === epoch && current?.uid === owner.uid && current.token === owner.token ? challenge : null
  }, [])

  const confirmCurrentEmailVerification = useCallback(async (verificationId: string, code: string) => {
    const owner = readAccount()
    if (!owner?.token) return false
    const epoch = sessionEpoch.current
    // A profile read started before confirmation must not restore the old false flag.
    profileRefreshSequence.current += 1
    const profile = await apiConfirmCurrentEmailVerification(owner.token, verificationId, code.trim())
    return mergeProfileForSession(owner.token, owner.uid, epoch, profile, owner)
  }, [mergeProfileForSession])

  /** ローカルDBから全部読み直す */
  const reload = useCallback(async () => {
    const epoch = sessionEpoch.current
    if (!pageIsCurrent()) return
    const [e, m, c, s, st, pm, pc, rt, b, cs, ca, at, er] = await Promise.all([
      activeExpenses(),
      activeMembers(),
      activeCategories(),
      activeSplits(),
      activeSettlements(),
      activePaymentMethods(),
      activePrepaidCharges(),
      activeRecurringTemplates(),
      activeBudgets(),
      activeCardStatements(),
      db.cashAccounts.filter((r) => !r.deleted).toArray(),
      db.accountTransfers.filter((r) => !r.deleted).toArray(),
      db.expenseRefunds.filter((r) => !r.deleted).toArray(),
    ])
    if (sessionEpoch.current !== epoch || !pageIsCurrent()) return
    e.sort((a, b) => b.purchasedAtMillis - a.purchasedAtMillis)
    m.sort((a, b) => a.name.localeCompare(b.name))
    setExpenses((old) => reuseUnchangedRows(old, e))
    setMembers((old) => reuseUnchangedRows(old, m))
    setCategories((old) => reuseUnchangedRows(old, c))
    setSplits((old) => reuseUnchangedRows(old, s))
    setSettlements((old) => reuseUnchangedRows(old, st))
    setPaymentMethods((old) => reuseUnchangedRows(old, pm))
    setPrepaidCharges((old) => reuseUnchangedRows(old, pc))
    setRecurringTemplates((old) => reuseUnchangedRows(old, rt))
    setBudgets((old) => reuseUnchangedRows(old, b))
    setCardStatements((old) => reuseUnchangedRows(old, cs))
    setCashAccounts((old) => reuseUnchangedRows(old, ca))
    setAccountTransfers((old) => reuseUnchangedRows(old, at))
    setExpenseRefunds((old) => reuseUnchangedRows(old, er))
  }, [])

  /** 登録日を迎えた定期項目を記録する。ログイン中は、ほかの端末の変更を受け取った後にだけ呼ぶ。 */
  const recordDueItems = useCallback(async () => {
    if (!pageIsCurrent()) return 0
    const added = await postAutomaticRecurring().catch(() => 0)
    if (added) {
      changeVersionRef.current += 1
      localStorage.setItem(LS_DIRTY, '1')
      setHasPendingChanges(true)
      await reload()
      notify(`定期項目を${added}件、自動で登録しました`)
    }
    return added
  }, [notify, reload])

  // ---------------- 同期 ----------------

  const syncNow = useCallback(
    async (showMessage = true, tokenOverride?: string) => {
      const savedSession = readAccount()
      const token = tokenOverride ?? savedSession?.token
      const ownerUid = savedSession?.uid
      if (!token || !ownerUid || !pageMatches(ownerUid)) {
        if (showMessage) notify('先にログインしてください', 'error')
        return false
      }
      if (syncingRef.current) {
        pendingSyncRef.current = true
        return false
      }
      const versionAtStart = changeVersionRef.current
      syncingRef.current = true
      setSyncing(true)
      try {
        const sameOwner = () => readAccount()?.uid === ownerUid && pageMatches(ownerUid)
        // 変わった記録だけを送り、サーバーの変更番号の続きだけを受け取る。
        // 端末の時計は使わないので、時刻のズレで古いレコードが届かない問題は起きない。
        const exchanged = await exchangeChanges(pageSyncProgress(), ownerUid, {
          read: readSyncSnapshot,
          apply: applySyncChanges,
          send: (plan) => apiSync(token, 0, plan.changes, ownerUid, verifiedSettlementOwner.current === ownerUid, plan.cursor),
          isCurrent: sameOwner,
        })
        if (!exchanged) return false
        const res = exchanged.answer
        // サーバーに無かった記録（バックアップからの復元後など）は続けて送り直す
        if (exchanged.unsent) pendingSyncRef.current = true
        verifiedSettlementOwner.current = res.settlementAccountsSupported ? ownerUid : undefined
        setSettlementOwner(verifiedSettlementOwner.current)

        // 端末ごとに既定品目のIDが違うと重複するので、取り込み後にまとめる。
        // 消えた分は次回の同期で他の端末にも反映される。
        const deduped = await dedupeCategories()
        if (!sameOwner()) return false

        setDebts((old) => reuseUnchangedRows(old, res.debts))
        setInvitations(res.invitations)
        localStorage.setItem(LS_LAST_SYNC, String(res.serverTime))
        setLastSync(res.serverTime)
        setSyncError(false)
        setSyncProblem('')
        if (changeVersionRef.current === versionAtStart) {
          localStorage.removeItem(LS_DIRTY)
          setHasPendingChanges(false)
        }
        await reload()
        // 重複整理で消した分をサーバーにも伝える
        if (deduped) pendingSyncRef.current = true
        const recorded = await recordDueItems()
        if (recorded) pendingSyncRef.current = true
        // 削除を取り消した場合は、自動同期でも知らせる
        if (res.notices.length) notify(res.notices.join('。\n'))
        else if (showMessage && !recorded) notify('同期しました')
        return true
      } catch (err) {
        setSyncError(true)
        setSyncProblem(err instanceof ApiError && err.status === 422 ? err.detail : '')
        if (err instanceof ApiError && err.status === 401 && readAccount()?.token === token && readAccount()?.uid === ownerUid) {
          // トークン無効 → ローカルは残したままログイン画面へ
          localStorage.removeItem(LS_ACCOUNT)
          sessionEpoch.current += 1
          setAccount(null)
          clearLedgerView()
          localStorage.setItem(LS_OFFLINE, '0')
          restartLedgerPage()
        } else if (showMessage) {
          notify(
            `同期に失敗しました: ${err instanceof Error ? err.message : ''}`,
            'error',
          )
        }
        return false
      } finally {
        syncingRef.current = false
        setSyncing(false)
        if (pendingSyncRef.current) {
          pendingSyncRef.current = false
          void syncNow(false)
        }
      }
    },
    [account, notify, recordDueItems, reload, clearLedgerView],
  )

  const autoSync = useCallback(() => {
    changeVersionRef.current += 1
    localStorage.setItem(LS_DIRTY, '1')
    setHasPendingChanges(true)
    if (account?.token) void syncNow(false)
  }, [account, syncNow])

  // 起動時
  const sessionUpgradeAttempts = useRef(new Set<string>())
  useEffect(() => {
    void (async () => {
      if (!pageIsCurrent()) return
      const anonymous = pageMatches(null)
      const seeded = anonymous ? await seedCategoriesIfEmpty(true) : false
      if (anonymous && seeded) {
        const defaults = await db.categories.toArray()
        localStorage.setItem(pageSetting('guestCategoryPresets'), String(defaults[0]?.updatedAt ?? '1'))
      }
      await seedPaymentMethodsIfEmpty()
      if (!localStorage.getItem(pageSetting('defaultMethodsReleased'))) {
        await releaseUntouchedDefaultMethods()
        localStorage.setItem(pageSetting('defaultMethodsReleased'), '1')
      }
      await reload()
      let savedAccount = readAccount()
      const legacyToken = savedAccount?.token
      if (legacyToken && legacyToken !== 'cookie' && !sessionUpgradeAttempts.current.has(legacyToken)) {
        sessionUpgradeAttempts.current.add(legacyToken)
        try {
          const upgradedAccount = await apiUpgradeSession(legacyToken)
          const currentAccount = readAccount()
          if (currentAccount?.token === legacyToken) {
            // Migration only replaces the saved session marker; it does not reset local data or owner metadata.
            savedAccount = { ...upgradedAccount, token: 'cookie' }
            localStorage.setItem(LS_ACCOUNT, JSON.stringify(savedAccount))
            sessionEpoch.current += 1
            setAccount(savedAccount)
          }
        } catch {
          // Keep the legacy account and bearer token. Normal authenticated requests can continue to use it.
        }
      }
      // Re-read in case another login completed while the startup upgrade was in flight.
      savedAccount = readAccount()
      if (savedAccount?.token) void syncNow(false, savedAccount.token)
      else await recordDueItems()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 圏外で保存したデータは、オンライン復帰時に自動で再送する。
  // サーバーだけが停止している場合にも、未同期中は1分ごと、受信だけの失敗は5分ごとに再試行する。
  useEffect(() => {
    if (!account?.token) return
    const retry = () => void syncNow(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) retry()
    }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', onVisible)
    const delay = syncRetryDelay(hasPendingChanges, syncError)
    const timer = delay === null ? undefined : window.setInterval(retry, delay)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', onVisible)
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [account, hasPendingChanges, syncError, syncNow])

  // 開いたまま日付が変わったときと、戻ってきたときにも登録日を確かめる。
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== 'visible') return
      if (account?.token) void syncNow(false)
      else void recordDueItems()
    }
    const timer = window.setInterval(check, 60 * 60 * 1000)
    if (!account?.token) document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [account, recordDueItems, syncNow])

  const context: StoreContext = {
    cashAccounts, expenseRefunds, expenses, members, categories, splits, paymentMethods, prepaidCharges, cardStatements, budgets, settlementOwner, account, setCategories, setLoggingOut, setDebts, setAccount, setOfflineMode, setLastSync, setHasPendingChanges, setSyncError, setMessage, logoutStarted, sessionEpoch, LS_LAST_SYNC, LS_DIRTY, clearLedgerView, notify, reload, autoSync, recordDueItems,
  }

  // ---------------- 認証 ----------------

  const {
    login, acceptSocialAccount, register, updateAvatar, updateNickname, requestEmailChange, confirmEmailChange, requestReset, resetPassword, enterOffline, backToAuth, logout, logoutAll, deleteAccount,
  } = useAccountActions(context)

  // ---------------- 明細 ----------------

  const {
    saveExpense, deleteExpense, splitIndex, splitsOfExpense, addMember, renameMember, deleteMember, memberName, paymentMethodName, settlementAccountsSupported, recordSettlement, deleteSettlement, addCategory, renameCategory, deleteCategory, reorderCategories,
  } = useLedgerActions(context)

  // ---------------- 決済方法・プリペイド ----------------

  const {
    savePaymentMethod, deletePaymentMethod, recordPrepaidCharge, deletePrepaidCharge,
  } = usePaymentActions(context)

  // ---------------- 定期項目 ----------------

  const {
    saveRecurringTemplate, automateRecurringTemplates, deleteRecurringTemplate, recurringRegistered, copyBudgets, registerRecurringTemplates, registerRecurringTemplate, saveBudget, deleteBudget, saveCardStatement, deleteCardStatement,
  } = usePlanningActions(context)

  // ---------------- レシートOCR ----------------

  const readReceipt = useCallback(
    async (file: File, mode: 'ai' | 'local' = 'local', includeItems = false): Promise<OcrResult | null> => {
      const token = account?.token
      if (!token) {
        notify('レシート読み取りにはログインが必要です', 'error')
        return null
      }
      try {
        return await apiReadReceipt(token, file, mode, categories.map((category) => category.name).slice(0, 100), includeItems)
      } catch (err) {
        notify(
          err instanceof ApiError && err.status === 429
            ? '読み取りの利用回数上限に達しました。時間をおいて再試行するか、手入力してください。'
            : err instanceof ApiError && err.detail
            ? err.detail
            : err instanceof ApiError && err.status === 503
              ? 'OCRサービスに接続できませんでした'
              : 'レシートを読み取れませんでした',
          'error',
        )
        return null
      }
    },
    [account, categories, notify],
  )

  // ---------------- バックアップ ----------------

  const ledgerRows = useMemo(
    () => ({
      accountTransfers, budgets, cardStatements, cashAccounts, categories, expenseRefunds, expenses, members,
      paymentMethods, prepaidCharges, recurringTemplates, settlements, splits,
    }),
    [accountTransfers, budgets, cardStatements, cashAccounts, categories, expenseRefunds, expenses, members,
      paymentMethods, prepaidCharges, recurringTemplates, settlements, splits,],
  )

  const exportCsv = useCallback(() => {
    void import('./store/backup').then(({ saveCsvFile }) => saveCsvFile(ledgerRows))
      .then(() => notify('CSVの保存・共有を終了しました')).catch(() => notify('CSVを保存・共有できませんでした', 'error'))
  }, [ledgerRows, notify])

  const exportJson = useCallback(() => {
    void import('./store/backup').then(({ saveJsonFile }) => saveJsonFile(ledgerRows))
      .then(() => notify('バックアップの保存・共有を終了しました')).catch(() => notify('バックアップを保存・共有できませんでした', 'error'))
  }, [ledgerRows, notify])

  const importJson = useCallback(
    async (preview: BackupPreview) => {
      try {
        const { writeBackup } = await import('./store/backup')
        const entries = await writeBackup(preview)
        await seedPaymentMethodsIfEmpty()
        await reload()
        notify(`取り込みが完了しました（収支明細${entries}件）`)
        autoSync()
      } catch (error) {
        notify(error instanceof Error ? `インポートに失敗しました: ${error.message}` : 'インポートに失敗しました', 'error')
      }
    },
    [autoSync, notify, reload],
  )

  // ---------------- 派生データ ----------------

  const splitSumMap = splitIndex.totals

  const splitSumOf = useCallback(
    (id: string) => splitSumMap.get(id) ?? 0,
    [splitSumMap],
  )
  const netAmount = useCallback(
    (e: Expense) => e.amountYen - (splitSumMap.get(e.id) ?? 0),
    [splitSumMap],
  )

  const summary = useMemo(
    () => monthlySummary([...expenses, ...refundAdjustments(expenseRefunds)], splitSumMap, month.year, month.month),
    [expenses, expenseRefunds, month, splitSumMap],
  )

  const balances = useMemo(
    () => memberBalances(members, splits, settlements),
    [members, settlements, splits],
  )

  const prepaidBalances = useMemo(
    () => computePrepaidBalances(paymentMethods, prepaidCharges, [...expenses, ...refundAdjustments(expenseRefunds)]),
    [expenses, expenseRefunds, paymentMethods, prepaidCharges],
  )
  const cardWithdrawals = useMemo(
    () => computeCardWithdrawals(paymentMethods, prepaidCharges, expenses, expenseRefunds),
    [expenses, expenseRefunds, paymentMethods, prepaidCharges],
  )

  const financeSave = async (action: () => Promise<unknown>) => {
    try { await action(); await reload(); autoSync(); notify('記録しました'); return true }
    catch (error) { notify(error instanceof Error ? error.message : '記録できませんでした', 'error'); return false }
  }
  const sharingAction = async (action: (token: string) => Promise<unknown>) => {
    if (!account?.token) { notify('招待・承認にはログインが必要です', 'error'); return false }
    if (!await syncNow(false)) { notify('先に同期を完了してください。通信状態を確認して再試行してください', 'error'); return false }
    try { await action(account.token); const refreshed = await syncNow(false); notify(refreshed ? '共有状態を更新しました' : '操作は完了しました。画面の状態更新には再同期が必要です'); return true }
    catch (error) { notify(error instanceof ApiError && error.status === 429 ? '招待の再送は24時間後にお試しください' : '共有操作を完了できませんでした。相手の名前と通信状態を確認してください', 'error'); return false }
  }

  const value: Store = {
    cashAccounts, accountTransfers, expenseRefunds, invitations,
    saveCashAccount: (row) => financeSave(() => persistCashAccount(row)),
    saveTransfer: (row) => financeSave(() => persistTransfer(row)),
    saveRefund: (row) => financeSave(() => persistRefund(row)),
    inviteMember: (id, nickname) => sharingAction((token) => apiInviteMember(token, id, nickname)),
    invitationAction: (id, action) => sharingAction((token) => apiInvitationAction(token, id, action)),
    expenses,
    members,
    categories,
    splits,
    settlements,
    paymentMethods,
    prepaidCharges,
    recurringTemplates,
    budgets,
    cardStatements,
    debts,
    summary,
    balances,
    prepaidBalances,
    cardWithdrawals,
    splitSumOf,
    netAmount,
    month,
    selectMonth: (year, month) => setMonth({ year, month }),
    currentMonth: () => {
      const date = new Date()
      setMonth({ year: date.getFullYear(), month: date.getMonth() + 1 })
    },
    prevMonth: () =>
      setMonth((m) =>
        m.month === 1
          ? { year: m.year - 1, month: 12 }
          : { year: m.year, month: m.month - 1 },
      ),
    nextMonth: () =>
      setMonth((m) =>
        m.month === 12
          ? { year: m.year + 1, month: 1 }
          : { year: m.year, month: m.month + 1 },
      ),
    account,
    offlineMode,
    guestAvailable: pageMatches(null) && pageIsCurrent(),
    loggedIn: !!account?.token,
    hasEntered: (!!account?.token || offlineMode) && pageMatches(account?.uid ?? null) && pageIsCurrent(),
    lastSync,
    syncing,
    hasPendingChanges,
    syncError,
    syncProblem,
    message,
    clearMessage,
    notify,
    login,
    acceptSocialAccount,
    register,
    requestReset,
    resetPassword,
    enterOffline,
    backToAuth,
    logout,
    logoutAll,
    deleteAccount,
    syncNow,
    updateAvatar,
    updateNickname,
    requestEmailChange,
    confirmEmailChange,
    refreshAccountProfile,
    requestCurrentEmailVerification,
    confirmCurrentEmailVerification,
    saveExpense,
    deleteExpense,
    splitsOfExpense,
    addMember,
    renameMember,
    deleteMember,
    memberName,
    paymentMethodName,
    settlementAccountsSupported,
    recordSettlement,
    deleteSettlement,
    addCategory,
    renameCategory,
    deleteCategory,
    reorderCategories,
    savePaymentMethod,
    deletePaymentMethod,
    recordPrepaidCharge,
    deletePrepaidCharge,
    saveRecurringTemplate,
    deleteRecurringTemplate,
    automateRecurringTemplates,
    registerRecurringTemplates,
    copyBudgets,
    registerRecurringTemplate,
    recurringRegistered,
    saveBudget,
    deleteBudget,
    saveCardStatement,
    deleteCardStatement,
    readReceipt,
    exportJson,
    exportCsv,
    importJson,
  }

  return <Ctx.Provider value={value}>{loggingOut
    ? <main role="status">この端末の家計簿を閉じました。サーバーでのログアウトを確認しています。</main>
    : children}</Ctx.Provider>
}
