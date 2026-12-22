import { exportFile } from './native/files'
import { csvCell } from './csv'
import { rememberAccountDeletion } from './accountDeletionNotice'
import { lockAndRevoke, type LogoutScope } from './logoutStatus'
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
  apiLogin,
  type MfaChallenge,
  apiUpgradeSession,
  apiConfirmEmailChange,
  apiDeleteAccount,
  identityProblem,
  apiLogout,
  apiLogoutAll,
  apiRegister,
  apiRequestEmailChange,
  apiReadProfile,
  apiRequestCurrentEmailVerification,
  apiConfirmCurrentEmailVerification,
  type EmailVerificationChallenge,
  apiRequestReset,
  apiResetPassword,
  apiInviteMember, apiInvitationAction,
  apiReadReceipt,
  apiSync,
  apiUpdateAvatar,
  apiUpdateNickname,
  type OcrResult,
} from './api'
import { applySyncChanges, readSyncSnapshot } from './sync/local'
import { exchangeChanges, forgetProgress } from './sync/delta'
import { reuseUnchangedRows } from './sync/records'
import { indexSplits, memberBalances, monthlySummary } from './domain/ledger'
import { clearDrafts, type ExpenseDraft } from './entries/draft'
import { MAX_ENTRY_YEN, parseYenAmount } from './entries/amount'
import { deleteExpenseWrite, DuplicateFinancialMessageError, ExpenseChangedError, undoExpenseWrite, writeExpense, type ExpenseUndo } from './entries/persistence'
import { writeReviewedPayment } from './entries/reviewedPayment'
import { automaticStart, isPlanningAmount, recurringSource, type BulkPlanningResult } from './domain/planning'
import { copyMissingBudgets, newBudgetId, postAutomaticRecurring, postRecurring } from './domain/planningPersistence'
import { saveSettlement, saveCashAccount as persistCashAccount, saveTransfer as persistTransfer, saveRefund as persistRefund } from './finance/persistence'
import { refundAdjustments, refundTotal } from './finance/ledger'
import { validateFinance } from './finance/validation'
import { BACKUP_VERSION, requireCompatibleReplacement, type BackupPreview } from './finance/backup'
export type { ExpenseDraft, DraftSplit } from './entries/draft'
import { prepareAvatar } from './avatar'
import { matchesAccountProfileSnapshot, type AccountProfileSnapshot } from './accountProfile'
import { ACCOUNT_KEY as LS_ACCOUNT, pageIsCurrent, pageMatches, pageSetting, prepareAccountLedger,
  pageSyncProgress, readAccount, requestGuestSignIn, restartLedgerPage } from './ledgerSession'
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
  clearLocalData,
  DEFAULT_CASH_METHOD_ID,
  DEFAULT_OTHER_METHOD_ID,
  db,
  dedupeCategories,
  seedCategoriesIfEmpty,
  releaseUntouchedDefaultMethods,
  seedPaymentMethodsIfEmpty,
} from './db'
import { computeCardWithdrawals, computePrepaidBalances } from './payments'
import { normalizePaymentNetworks, validPaymentNetworks, type PaymentNetwork } from './paymentNetworks'
import {
  DEFAULT_TITLE,
  PAYMENT_TYPES,
  TYPE_EXPENSE,
  TYPE_INCOME,
  newId,
  now,
  type Account,
  type CashAccount, type AccountTransfer, type ExpenseRefund, type SplitInvitation,
  type Budget,
  type CardStatement,
  type CardStatementStatus,
  type Category,
  type CardWithdrawal,
  type Debt,
  type Expense,
  type ExpenseSplit,
  type Member,
  type MemberBalance,
  type MonthlySummary,
  type PaymentMethod,
  type PaymentType,
  type PrepaidBalance,
  type PrepaidCharge,
  type RecurringTemplate,
  type Settlement,
} from './types'

const LS_OFFLINE = 'kakeibo.offline'

export const emptyDraft = (): ExpenseDraft => ({
  editingId: null,
  type: '',
  title: '',
  amountYen: '',
  category: DEFAULT_TITLE,
  purchasedAtMillis: now(),
  source: 'manual',
  paymentMethodId: DEFAULT_CASH_METHOD_ID,
  splits: [],
})

export interface PaymentMethodDraft {
  paymentNetworks?: PaymentNetwork[]
  cashAccountId?: string
  editingId: string | null
  name: string
  type: PaymentType
  cardLastFour: string
  closingDay: number
  paymentDay: number
}

export interface PrepaidChargeDraft {
  prepaidMethodId: string
  fundingMethodId: string
  amountYen: string
  chargedAtMillis: number
  note: string
}

export interface RecurringTemplateDraft {
  editingId: string | null
  title: string
  amountYen: string
  category: string
  type: string
  paymentMethodId: string
  dayOfMonth: number
  active: boolean
  autoPost: boolean
}

export interface CardStatementDraft {
  cashAccountId?: string
  paidAtMillis?: number
  paymentMethodId: string
  withdrawalAtMillis: number
  actualAmountYen: string
  status: CardStatementStatus
  note: string
}

interface Store {
  cashAccounts: CashAccount[]
  accountTransfers: AccountTransfer[]
  expenseRefunds: ExpenseRefund[]
  invitations: SplitInvitation[]
  saveCashAccount: (row: CashAccount) => Promise<boolean>
  saveTransfer: (row: AccountTransfer) => Promise<boolean>
  saveRefund: (row: ExpenseRefund) => Promise<boolean>
  inviteMember: (memberId: string, nickname: string) => Promise<boolean>
  invitationAction: (id: string, action: 'accept' | 'reject' | 'revoke') => Promise<boolean>
  // データ
  expenses: Expense[]
  members: Member[]
  categories: Category[]
  splits: ExpenseSplit[]
  settlements: Settlement[]
  paymentMethods: PaymentMethod[]
  prepaidCharges: PrepaidCharge[]
  recurringTemplates: RecurringTemplate[]
  budgets: Budget[]
  cardStatements: CardStatement[]
  debts: Debt[]
  // 派生
  summary: MonthlySummary
  balances: MemberBalance[]
  prepaidBalances: PrepaidBalance[]
  cardWithdrawals: CardWithdrawal[]
  splitSumOf: (expenseId: string) => number
  netAmount: (e: Expense) => number
  // 月
  month: { year: number; month: number }
  selectMonth: (year: number, month: number) => void
  currentMonth: () => void
  prevMonth: () => void
  nextMonth: () => void
  // アカウント
  account: Account | null
  offlineMode: boolean
  guestAvailable: boolean
  loggedIn: boolean
  hasEntered: boolean
  lastSync: number
  syncing: boolean
  hasPendingChanges: boolean
  syncError: boolean
  /** 接続ではなく記録の内容が原因で同期できないときの説明 */
  syncProblem: string
  // メッセージ
  message: { text: string; kind: 'ok' | 'error'; action?: { label: string; onClick: () => void } } | null
  clearMessage: () => void
  notify: (text: string, kind?: 'ok' | 'error') => void
  // 認証
  login: (identifier: string, password: string) => Promise<MfaChallenge | undefined>
  acceptSocialAccount: (account: Account, isNewAccount?: boolean) => Promise<void>
  register: (
    email: string,
    nickname: string,
    password: string,
  ) => ReturnType<typeof apiRegister>
  requestReset: (email: string) => Promise<boolean>
  resetPassword: (
    email: string,
    code: string,
    newPassword: string,
  ) => Promise<boolean>
  enterOffline: () => void
  backToAuth: () => void
  logout: () => Promise<void>
  logoutAll: () => Promise<void>
  deleteAccount: (currentPassword: string, code?: string) => Promise<boolean>
  syncNow: (showMessage?: boolean) => Promise<boolean>
  updateAvatar: (file: File | null) => Promise<boolean>
  updateNickname: (nickname: string) => Promise<boolean>
  requestEmailChange: (newEmail: string, currentPassword: string, code?: string) => Promise<boolean>
  confirmEmailChange: (code: string) => Promise<boolean>
  refreshAccountProfile: () => Promise<void>
  requestCurrentEmailVerification: () => Promise<EmailVerificationChallenge | null>
  confirmCurrentEmailVerification: (verificationId: string, code: string) => Promise<boolean>
  // 明細
  saveExpense: (draft: ExpenseDraft, options?: { gmailBatchOwner: string }) => Promise<string | false>
  deleteExpense: (e: Expense) => Promise<void>
  splitsOfExpense: (expenseId: string) => ExpenseSplit[]
  // メンバー
  addMember: (name: string) => Promise<boolean>
  renameMember: (member: Member, name: string) => Promise<boolean>
  deleteMember: (m: Member) => Promise<void>
  memberName: (id: string) => string
  paymentMethodName: (id: string) => string
  // 清算
  settlementAccountsSupported: boolean
  recordSettlement: (memberId: string, amount: number, details?: { cashAccountId?: string; dateMillis: number }) => Promise<boolean>
  deleteSettlement: (s: Settlement) => Promise<void>
  // 品目
  addCategory: (name: string) => Promise<void>
  renameCategory: (c: Category, name: string) => Promise<void>
  deleteCategory: (c: Category) => Promise<void>
  reorderCategories: (ordered: Category[]) => Promise<void>
  // 決済方法・プリペイド
  savePaymentMethod: (draft: PaymentMethodDraft) => Promise<boolean>
  deletePaymentMethod: (method: PaymentMethod) => Promise<void>
  recordPrepaidCharge: (draft: PrepaidChargeDraft) => Promise<boolean>
  deletePrepaidCharge: (charge: PrepaidCharge) => Promise<void>
  // 定期項目
  saveRecurringTemplate: (draft: RecurringTemplateDraft) => Promise<boolean>
  deleteRecurringTemplate: (template: RecurringTemplate) => Promise<void>
  automateRecurringTemplates: () => Promise<void>
  copyBudgets: (source: string, target: string, reviewed: Budget[]) => Promise<BulkPlanningResult | false>
  registerRecurringTemplates: (reviewed: RecurringTemplate[], year: number, month: number) => Promise<BulkPlanningResult | false>
  registerRecurringTemplate: (template: RecurringTemplate, year: number, month: number, reviewedEquivalent?: Expense) => Promise<boolean>
  recurringRegistered: (templateId: string, year: number, month: number) => boolean
  // 予算
  saveBudget: (monthKey: string, category: string, amountYen: number) => Promise<boolean>
  deleteBudget: (budget: Budget) => Promise<void>
  // カード請求
  saveCardStatement: (draft: CardStatementDraft) => Promise<boolean>
  deleteCardStatement: (statement: CardStatement) => Promise<void>
  // レシートOCR
  readReceipt: (file: File, mode?: 'ai' | 'local', includeItems?: boolean) => Promise<OcrResult | null>
  // バックアップ
  exportJson: () => void
  exportCsv: () => void
  importJson: (preview: BackupPreview) => Promise<void>
}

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
  // サーバーだけが停止している場合にも、未同期中は1分ごとに再試行する。
  useEffect(() => {
    if (!account?.token) return
    const retry = () => void syncNow(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) retry()
    }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', onVisible)
    const timer = hasPendingChanges
      ? window.setInterval(retry, 60 * 1000)
      : undefined
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', onVisible)
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [account, hasPendingChanges, syncNow])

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

  // ---------------- 認証 ----------------

  const applyLogin = useCallback(
    async (acc: Account, isNewAccount = false) => {
      await prepareAccountLedger(acc, isNewAccount)
      if (!pageIsCurrent()) { restartLedgerPage(); return }
      const url = new URL(location.href)
      if (url.searchParams.has('social')) {
        url.searchParams.delete('social')
        history.replaceState(history.state, '', url)
      }
      localStorage.setItem(LS_ACCOUNT, JSON.stringify(acc))
      localStorage.setItem(LS_OFFLINE, '0')
      restartLedgerPage()
    },
    [],
  )

  const authErrorText = (err: unknown) => {
    if (err instanceof ApiError) {
      if (err.detail.includes('phone already used'))
        return 'この電話番号は既に使われています'
      if (err.detail.includes('email already used'))
        return 'このメールアドレスは既に使われています'
      if (err.detail.includes('nickname already used'))
        return 'このニックネームは既に使われています'
      if (err.status === 401) return 'ユーザー名またはパスワードが違います'
      return err.detail || `エラー (${err.status})`
    }
    return 'サーバーに接続できませんでした'
  }

  const login = useCallback(
    async (identifier: string, password: string) => {
      try {
        const acc = await apiLogin(identifier, password, true)
        if ('challenge' in acc) return acc
        await applyLogin(acc)
        notify('ログインしました')
      } catch (err) {
        notify(authErrorText(err), 'error')
      }
    },
    [applyLogin, notify],
  )

  const acceptSocialAccount = useCallback(async (acc: Account, isNewAccount = false) => {
    await applyLogin(acc, isNewAccount)
    notify('ログインしました')
  }, [applyLogin, notify])

  const register = useCallback(
    (email: string, nickname: string, password: string) =>
      apiRegister(email, nickname, password),
    [],
  )

  const updateAvatar = useCallback(
    async (file: File | null) => {
      if (!account?.token) {
        notify('プロフィール画像の変更にはログインが必要です', 'error')
        return false
      }
      try {
        const avatarDataUrl = file ? await prepareAvatar(file) : ''
        const savedAvatar = await apiUpdateAvatar(account.token, avatarDataUrl)
        if (!pageIsCurrent()) return false
        const updatedAccount = { ...account, avatarDataUrl: savedAvatar }
        localStorage.setItem(LS_ACCOUNT, JSON.stringify(updatedAccount))
        setAccount(updatedAccount)
        notify(file ? 'プロフィール画像を変更しました' : 'プロフィール画像を削除しました')
        return true
      } catch (err) {
        notify(
          err instanceof ApiError
            ? err.detail || 'プロフィール画像を変更できませんでした'
            : err instanceof Error
              ? err.message
              : 'プロフィール画像を変更できませんでした',
          'error',
        )
        return false
      }
    },
    [account, notify],
  )

  const updateNickname = useCallback(
    async (nickname: string) => {
      const trimmed = nickname.trim()
      if (!account?.token || !trimmed) return false
      try {
        const profile = await apiUpdateNickname(account.token, trimmed)
        if (!pageIsCurrent()) return false
        const updatedAccount = { ...account, ...profile }
        localStorage.setItem(LS_ACCOUNT, JSON.stringify(updatedAccount))
        setAccount(updatedAccount)
        notify('名前を変更しました')
        return true
      } catch (err) {
        notify(
          err instanceof ApiError && err.detail.includes('nickname already used')
            ? 'このニックネームは既に使われています'
            : err instanceof ApiError
              ? err.detail || '名前を変更できませんでした'
              : 'サーバーに接続できませんでした',
          'error',
        )
        return false
      }
    },
    [account, notify],
  )

  const requestEmailChange = useCallback(
    async (newEmail: string, currentPassword: string, code = '') => {
      if (!account?.token) return false
      try {
        await apiRequestEmailChange(account.token, newEmail.trim(), currentPassword, code.trim())
        notify('新しいメールアドレスに確認コードを送りました')
        return true
      } catch (err) {
        const text =
          identityProblem(err)
            ?? (err instanceof ApiError && err.detail.includes('email already used')
              ? 'このメールアドレスは既に使われています'
              : err instanceof ApiError && err.detail.includes('email unchanged')
                ? '現在と同じメールアドレスです'
                : err instanceof ApiError && err.detail.includes('invalid email')
                  ? 'メールアドレスの形式を確認してください'
                  : err instanceof ApiError && err.detail.includes('email send failed')
                    ? '確認メールを送信できませんでした'
                    : 'メールアドレスの変更を開始できませんでした')
        notify(text, 'error')
        return false
      }
    },
    [account, notify],
  )

  const confirmEmailChange = useCallback(
    async (code: string) => {
      if (!account?.token) return false
      try {
        const profile = await apiConfirmEmailChange(account.token, code.trim())
        if (!pageIsCurrent()) return false
        const updatedAccount = { ...account, ...profile }
        localStorage.setItem(LS_ACCOUNT, JSON.stringify(updatedAccount))
        setAccount(updatedAccount)
        notify('メールアドレスを変更しました')
        return true
      } catch (err) {
        notify(
          err instanceof ApiError && err.detail.includes('email already used')
            ? 'このメールアドレスは既に使われています'
            : '確認コードが違うか、期限が切れています',
          'error',
        )
        return false
      }
    },
    [account, notify],
  )

  const requestReset = useCallback(
    async (email: string) => {
      try {
        await apiRequestReset(email)
        notify('再設定コードをメールに送りました')
        return true
      } catch {
        notify('送信に失敗しました', 'error')
        return false
      }
    },
    [notify],
  )

  const resetPassword = useCallback(
    async (email: string, code: string, newPassword: string) => {
      try {
        await apiResetPassword(email, code, newPassword)
        notify('パスワードを再設定しました。ログインしてください')
        return true
      } catch {
        notify('再設定に失敗しました（コードの期限切れ/不一致）', 'error')
        return false
      }
    },
    [notify],
  )

  const enterOffline = useCallback(() => {
    if (!pageMatches(null) || !pageIsCurrent()) {
      setOfflineMode(false)
      notify('端末に保存された家計簿を開くにはログインしてください', 'error')
      return
    }
    localStorage.setItem(LS_OFFLINE, '1')
    setOfflineMode(true)
  }, [notify])

  const backToAuth = useCallback(() => {
    requestGuestSignIn()
    localStorage.setItem(LS_OFFLINE, '0')
    setOfflineMode(false)
  }, [])

  const lockLocalSession = useCallback(() => {
    if (!pageIsCurrent()) return
    // ローカルデータは消さない（未同期の変更を守る）
    const uid = readAccount()?.uid
    if (uid) clearDrafts(localStorage, uid)
    localStorage.removeItem(LS_ACCOUNT)
    localStorage.setItem(LS_OFFLINE, '0')
    sessionEpoch.current += 1
    setAccount(null)
    setOfflineMode(false)
    clearLedgerView()
  }, [clearLedgerView])

  const leaveAccount = useCallback(async (scope: LogoutScope) => {
    if (logoutStarted.current) return
    if (!pageIsCurrent()) { restartLedgerPage(); return }
    const token = account?.token
    if (!token) return
    logoutStarted.current = true
    setLoggingOut(true)
    await lockAndRevoke(scope, () => scope === 'all-devices' ? apiLogoutAll(token, account.uid) : apiLogout(token, account.uid), lockLocalSession)
    restartLedgerPage()
  }, [account, lockLocalSession])

  const logout = useCallback(() => leaveAccount('this-device'), [leaveAccount])
  const logoutAll = useCallback(() => leaveAccount('all-devices'), [leaveAccount])

  const deleteAccount = useCallback(
    async (currentPassword: string, code = '') => {
      const token = account?.token
      if (!token || !currentPassword) return false
      try {
        if (!pageIsCurrent()) { restartLedgerPage(); return false }
        const result = await apiDeleteAccount(token, currentPassword, account.uid, code.trim())
        rememberAccountDeletion(result)
        if (!pageIsCurrent()) { restartLedgerPage(); return true }
        await clearLocalData(null)
        await forgetProgress(pageSyncProgress())
        if (account?.uid) clearDrafts(localStorage, account.uid)
        localStorage.removeItem(LS_ACCOUNT)
        localStorage.removeItem(LS_LAST_SYNC)
        localStorage.removeItem(LS_DIRTY)
        localStorage.setItem(LS_OFFLINE, '0')
        sessionEpoch.current += 1
        setAccount(null)
        setOfflineMode(false)
        setLastSync(0)
        setHasPendingChanges(false)
        setSyncError(false)
        setDebts([])
        restartLedgerPage()
        notify('アカウントとサーバー上のデータを削除しました')
        return true
      } catch (err) {
        notify(
          identityProblem(err) ?? 'アカウントを削除できませんでした',
          'error',
        )
        return false
      }
    },
    [account, notify, reload],
  )

  // ---------------- 明細 ----------------

  const offerExpenseUndo = useCallback((ticket: ExpenseUndo, operation: '保存' | '削除') => {
    const owner = account?.uid ?? 'offline'
    const epoch = sessionEpoch.current
    let undoing = false
    setMessage({
      text: `${operation}しました`,
      kind: 'ok',
      action: { label: '取り消す', onClick: () => {
        if (undoing || sessionEpoch.current !== epoch || (readAccount()?.uid ?? 'offline') !== owner) return
        undoing = true
        void (async () => {
          try {
            if (!await undoExpenseWrite(ticket)) {
              notify(`${operation}後に明細が変更・再登録されたため取り消せません。履歴を確認してください`, 'error')
              return
            }
            await reload()
            notify(`直前の${operation}を取り消しました`)
            autoSync()
          } catch { notify('取り消せませんでした。履歴を確認してください', 'error') }
        })()
      } },
    })
  }, [account?.uid, autoSync, notify, reload])

  const saveExpense = useCallback(
    async (draft: ExpenseDraft, options?: { gmailBatchOwner: string }) => {
      const { amount } = parseYenAmount(draft.amountYen, MAX_ENTRY_YEN)
      if (amount === undefined) {
        notify('金額を入力してください', 'error')
        return false
      }
      if (!['income', 'expense'].includes(draft.type) || !Number.isFinite(new Date(draft.purchasedAtMillis).getTime())) {
        notify('種類と記録日時を確認してください', 'error')
        return false
      }
      const valid = draft.splits
        .map((s) => ({ memberId: s.memberId, amount: parseInt(s.amount, 10) }))
        .filter((s) => Number.isFinite(s.amount) && s.amount > 0)
      if (draft.type === TYPE_EXPENSE && valid.some((split) => !members.some((member) => member.id === split.memberId))) {
        notify('割り勘メンバーが削除されています。選び直すか、該当の割り勘を外してください', 'error')
        return false
      }
      const splitSum = valid.reduce((a, b) => a + b.amount, 0)
      if (splitSum > amount) {
        notify(`割り勘の合計（¥${splitSum}）が金額を超えています`, 'error')
        return false
      }
      const paymentMethodId =
        draft.type === TYPE_EXPENSE
          ? draft.paymentMethodId || DEFAULT_CASH_METHOD_ID
          : ''
      const paymentMethod = paymentMethods.find(
        (method) => method.id === paymentMethodId,
      )
      if (draft.type === TYPE_EXPENSE && !paymentMethod) {
        notify('決済方法を選んでください', 'error')
        return false
      }
      const prior = draft.editingId ? expenses.find((row) => row.id === draft.editingId) : undefined
      // Keep the historical snapshot when editing; changing the default account is not retroactive.
      const cashAccountId = draft.type === TYPE_EXPENSE && ['credit', 'prepaid'].includes(paymentMethod!.type) ? '' :
        draft.cashAccountId ?? (prior && prior.paymentMethodId === paymentMethodId ? prior.cashAccountId ?? '' : paymentMethod?.cashAccountId ?? '')
      if (cashAccountId && !cashAccounts.some((row) => row.id === cashAccountId)) { notify('口座を選び直してください', 'error'); return false }
      const refunded = draft.editingId ? refundTotal(expenseRefunds, draft.editingId) : 0
      if (refunded && (draft.type !== TYPE_EXPENSE || amount - splitSum < refunded)) { notify('返金済みの本人負担額を下回る変更はできません', 'error'); return false }
      if (paymentMethod?.type === 'prepaid') {
        const charged = prepaidCharges
          .filter((charge) => charge.prepaidMethodId === paymentMethod.id)
          .reduce((sum, charge) => sum + charge.amountYen, 0)
        const spentExceptEditing = expenses
          .filter(
            (expense) =>
              expense.id !== draft.editingId &&
              expense.type === TYPE_EXPENSE &&
              expense.paymentMethodId === paymentMethod.id,
          )
          .reduce((sum, expense) => sum + expense.amountYen, 0)
        const transferredOut = prepaidCharges.filter((charge) => charge.fundingMethodId === paymentMethod.id).reduce((sum, charge) => sum + charge.amountYen, 0)
        const available = charged - transferredOut - spentExceptEditing + expenseRefunds.filter((row) => row.paymentMethodId === paymentMethod.id).reduce((sum, row) => sum + row.amountYen, 0)
        if (amount > available) {
          notify(
            `「${paymentMethod.name}」の残高（¥${available.toLocaleString()}）が不足しています`,
            'error',
          )
          return false
        }
      }
      const ts = now()
      const id = draft.editingId ?? newId()
      try {
        const expense: Expense = {
          id,
          title: draft.title.trim() || DEFAULT_TITLE,
          amountYen: amount,
          purchasedAtMillis: draft.purchasedAtMillis,
          category: draft.category.trim() || DEFAULT_TITLE,
          source: draft.source,
          type: draft.type,
          paymentMethodId,
          cashAccountId,
          updatedAt: ts,
          deleted: false,
        }
        if (options) {
          if (!paymentMethod || draft.editingId || draft.splits.length) return false
          const owner = options.gmailBatchOwner
          await writeReviewedPayment(expense, paymentMethod, () =>
            !!owner && account?.uid === owner && pageMatches(owner) && readAccount()?.uid === owner)
          // A successful commit must return its ID even if refreshing the UI fails.
          // Gmail can then retry the acknowledgement without saving a second expense.
          try {
            autoSync()
            await reload()
          } catch {
            setSyncError(true)
            notify('保存済みです。画面を開き直して同期状況をご確認ください', 'error')
          }
          return id
        }
        const ticket = await writeExpense(expense, draft.type === TYPE_EXPENSE ? valid.map((v) => ({
          id: newId(),
          expenseId: id,
          memberId: v.memberId,
          amountYen: v.amount,
          updatedAt: ts,
          deleted: false,
        })) : [])
        await reload()
        offerExpenseUndo(ticket, '保存')
        autoSync()
        return id
      } catch (error) {
        notify(error instanceof DuplicateFinancialMessageError ? error.message : '保存できませんでした。入力内容を確認して再試行してください', 'error')
        return false
      }
    },
    [account?.uid, autoSync, cashAccounts, expenseRefunds, expenses, members, notify, offerExpenseUndo, paymentMethods, prepaidCharges, reload],
  )

  const deleteExpense = useCallback(
    async (e: Expense) => {
      if (expenseRefunds.some((row) => row.expenseId === e.id)) { notify('返金記録がある明細は削除できません。先に返金記録を確認してください', 'error'); return }
      try {
        const ticket = await deleteExpenseWrite(e)
        await reload()
        offerExpenseUndo(ticket, '削除')
        autoSync()
      } catch (error) {
        notify(error instanceof ExpenseChangedError ? error.message : '削除できませんでした。履歴を確認して再試行してください', 'error')
      }
    },
    [autoSync, expenseRefunds, notify, offerExpenseUndo, reload],
  )

  const splitIndex = useMemo(() => indexSplits(expenses, splits), [expenses, splits])
  const splitsOfExpense = useCallback(
    (expenseId: string) => splitIndex.byExpense.get(expenseId) ?? [],
    [splitIndex],
  )

  // ---------------- メンバー ----------------

  const addMember = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return false
      if (members.some((member) => member.name === trimmed)) {
        notify(`「${trimmed}」は既に追加されています`, 'error')
        return false
      }
      const linkedUid = ''
      const finalName = trimmed
      await db.members.put({
        id: newId(),
        name: finalName,
        linkedUid,
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(
        linkedUid
          ? `「${finalName}」さんのアカウントと連携しました`
          : 'メンバーを追加しました',
      )
      autoSync()
      return true
    },
    [account, autoSync, members, notify, reload],
  )

  const renameMember = useCallback(
    async (member: Member, name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return false
      const linkedUid = member.linkedUid
      const finalName = trimmed
      if (
        members.some(
          (existing) => existing.id !== member.id && existing.name === finalName,
        )
      ) {
        notify(`「${finalName}」は既に追加されています`, 'error')
        return false
      }
      await db.members.put({
        ...member,
        name: finalName,
        linkedUid,
        updatedAt: now(),
      })
      await reload()
      notify('メンバーの表示名を変更しました（共有先は変わりません）')
      autoSync()
      return true
    },
    [account, autoSync, members, notify, reload],
  )

  const deleteMember = useCallback(
    async (m: Member) => {
      await db.members.put({ ...m, deleted: true, updatedAt: now() })
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  const memberNames = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members])
  const memberName = useCallback(
    (id: string) => memberNames.get(id) ?? '(削除済み)',
    [memberNames],
  )

  const paymentNames = useMemo(
    () => new Map(paymentMethods.map((method) => [method.id, method.name])), [paymentMethods],
  )
  const paymentMethodName = useCallback(
    (id: string) => paymentNames.get(id) ?? '未設定',
    [paymentNames],
  )

  // ---------------- 清算 ----------------

  const settlementAccountsSupported = !account?.uid || settlementOwner === account.uid
  const recordSettlement = useCallback(
    async (memberId: string, amount: number, details?: { cashAccountId?: string; dateMillis: number }) => {
      if (details?.cashAccountId && !settlementAccountsSupported) {
        notify('受取口座を保存できるように、先に同期を完了してください', 'error')
        return false
      }
      try {
        await saveSettlement({
          id: newId(), memberId, amountYen: amount, dateMillis: details?.dateMillis ?? now(),
          ...(details?.cashAccountId ? { cashAccountId: details.cashAccountId } : {}),
          updatedAt: now(), deleted: false,
        })
        await reload()
        notify('清算を記録しました')
        autoSync()
        return true
      } catch (error) {
        notify(error instanceof Error ? error.message : '清算を記録できませんでした', 'error')
        return false
      }
    },
    [autoSync, notify, reload, settlementAccountsSupported],
  )

  const deleteSettlement = useCallback(
    async (s: Settlement) => {
      try {
        await saveSettlement({ ...s, deleted: true })
        await reload()
        notify('清算を取り消しました')
        autoSync()
      } catch (error) { notify(error instanceof Error ? error.message : '清算を取り消せませんでした', 'error') }
    },
    [autoSync, notify, reload],
  )

  // ---------------- 品目 ----------------

  const addCategory = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      if (categories.some((c) => c.name === trimmed)) {
        notify(`「${trimmed}」は既にあります`, 'error')
        return
      }
      const maxPos = categories.reduce((a, c) => Math.max(a, c.position), -1)
      await db.categories.put({
        id: newId(),
        name: trimmed,
        position: maxPos + 1,
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      autoSync()
    },
    [autoSync, categories, notify, reload],
  )

  const renameCategory = useCallback(
    async (c: Category, name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      await db.categories.put({ ...c, name: trimmed, updatedAt: now() })
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  const deleteCategory = useCallback(
    async (c: Category) => {
      await db.categories.put({ ...c, deleted: true, updatedAt: now() })
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  const reorderCategories = useCallback(
    async (ordered: Category[]) => {
      setCategories(ordered)
      const ts = now()
      await db.categories.bulkPut(
        ordered.map((c, i) => ({ ...c, position: i, updatedAt: ts })),
      )
      await reload()
      autoSync()
    },
    [autoSync, reload],
  )

  // ---------------- 決済方法・プリペイド ----------------

  const savePaymentMethod = useCallback(
    async (draft: PaymentMethodDraft) => {
      const name = draft.name.trim()
      if (!name) {
        notify('決済方法の名前を入力してください', 'error')
        return false
      }
      if (
        paymentMethods.some(
          (method) => method.id !== draft.editingId && method.name === name,
        )
      ) {
        notify(`「${name}」は既に登録されています`, 'error')
        return false
      }
      if (
        draft.type === 'credit' &&
        (draft.closingDay < 1 ||
          draft.closingDay > 31 ||
          draft.paymentDay < 1 ||
          draft.paymentDay > 31)
      ) {
        notify('クレジットは締め日と引き落とし日を選んでください', 'error')
        return false
      }
      const existing = draft.editingId
        ? paymentMethods.find((method) => method.id === draft.editingId)
        : undefined
      if (draft.cashAccountId && !cashAccounts.some((row) => row.id === draft.cashAccountId)) { notify('口座を選び直してください', 'error'); return false }
      if (existing && [DEFAULT_CASH_METHOD_ID, DEFAULT_OTHER_METHOD_ID].includes(existing.id) && existing.type !== draft.type) { notify('標準の決済方法は種類を変更できません', 'error'); return false }
      const cardLastFour = draft.type === 'cash' ? '' : draft.cardLastFour.trim()
      if (draft.paymentNetworks !== undefined && !validPaymentNetworks(draft.paymentNetworks)) {
        notify('利用するタッチ決済を選び直してください', 'error')
        return false
      }
      const paymentNetworks = ['credit', 'debit', 'prepaid'].includes(draft.type)
        ? normalizePaymentNetworks(draft.paymentNetworks ?? existing?.paymentNetworks) : []
      if (!/^([0-9]{4})?$/.test(cardLastFour)) {
        notify('カード末尾は半角数字4桁で入力してください', 'error')
        return false
      }
      const isUsed = existing
        ? expenses.some((expense) => expense.paymentMethodId === existing.id) ||
          expenseRefunds.some((refund) => refund.paymentMethodId === existing.id) ||
          cardStatements.some((statement) => statement.paymentMethodId === existing.id) ||
          prepaidCharges.some(
            (charge) =>
              charge.prepaidMethodId === existing.id ||
              charge.fundingMethodId === existing.id,
          )
        : false
      if (existing && isUsed && existing.type !== draft.type) {
        notify('使用済みの決済方法は種類を変更できません', 'error')
        return false
      }
      await db.paymentMethods.put({
        id: draft.editingId ?? newId(),
        name,
        type: draft.type,
        closingDay: draft.type === 'credit' ? draft.closingDay : 0,
        paymentDay: draft.type === 'credit' ? draft.paymentDay : 0,
        cardLastFour,
        paymentNetworks,
        paymentNetworksKnown: !existing || existing.paymentNetworksKnown === true,
        cashAccountId: draft.type === 'prepaid' ? '' : draft.cashAccountId ?? existing?.cashAccountId ?? '',
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(draft.editingId ? '決済方法を更新しました' : '決済方法を追加しました')
      autoSync()
      return true
    },
    [autoSync, cardStatements, cashAccounts, expenseRefunds, expenses, notify, paymentMethods, prepaidCharges, reload],
  )

  const deletePaymentMethod = useCallback(
    async (method: PaymentMethod) => {
      if (
        method.id === DEFAULT_CASH_METHOD_ID ||
        method.id === DEFAULT_OTHER_METHOD_ID ||
        expenses.some((expense) => expense.paymentMethodId === method.id) ||
        expenseRefunds.some((refund) => refund.paymentMethodId === method.id) ||
        cardStatements.some((statement) => statement.paymentMethodId === method.id) ||
        prepaidCharges.some(
          (charge) =>
            charge.prepaidMethodId === method.id ||
            charge.fundingMethodId === method.id,
        )
      ) {
        notify('使用中の決済方法は削除できません', 'error')
        return
      }
      await db.paymentMethods.put({ ...method, deleted: true, updatedAt: now() })
      await reload()
      notify('決済方法を削除しました')
      autoSync()
    },
    [autoSync, cardStatements, expenseRefunds, expenses, notify, prepaidCharges, reload],
  )

  const recordPrepaidCharge = useCallback(
    async (draft: PrepaidChargeDraft) => {
      const amount = parseInt(draft.amountYen, 10)
      const prepaid = paymentMethods.find(
        (method) =>
          method.id === draft.prepaidMethodId && method.type === 'prepaid',
      )
      if (!prepaid) {
        notify('チャージ先のプリペイドを選んでください', 'error')
        return false
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        notify('チャージ額を入力してください', 'error')
        return false
      }
      if (draft.fundingMethodId === draft.prepaidMethodId) {
        notify('チャージ元には別の決済方法を選んでください', 'error')
        return false
      }
      if (
        draft.fundingMethodId &&
        !paymentMethods.some((method) => method.id === draft.fundingMethodId)
      ) {
        notify('チャージに使った決済方法を選んでください', 'error')
        return false
      }
      await db.prepaidCharges.put({
        id: newId(),
        prepaidMethodId: prepaid.id,
        fundingMethodId: draft.fundingMethodId,
        cashAccountId: (() => { const method = paymentMethods.find((m) => m.id === draft.fundingMethodId); return method && !['credit', 'prepaid'].includes(method.type) ? method.cashAccountId ?? '' : '' })(),
        amountYen: amount,
        chargedAtMillis: draft.chargedAtMillis,
        note: draft.note.trim(),
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(`${prepaid.name}にチャージしました`)
      autoSync()
      return true
    },
    [autoSync, notify, paymentMethods, reload],
  )

  const deletePrepaidCharge = useCallback(
    async (charge: PrepaidCharge) => {
      await db.prepaidCharges.put({ ...charge, deleted: true, updatedAt: now() })
      await reload()
      notify('チャージ記録を取り消しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  // ---------------- 定期項目 ----------------

  const saveRecurringTemplate = useCallback(
    async (draft: RecurringTemplateDraft) => {
      const amountYen = Number(draft.amountYen)
      const title = draft.title.trim()
      if (!title || !isPlanningAmount(amountYen)) {
        notify('定期項目の名前と金額を入力してください', 'error')
        return false
      }
      if (!draft.category.trim()) {
        notify('品目を選んでください', 'error')
        return false
      }
      if (!Number.isInteger(draft.dayOfMonth) || draft.dayOfMonth < 1 || draft.dayOfMonth > 31) {
        notify('登録日を選んでください', 'error')
        return false
      }
      if (draft.type === TYPE_EXPENSE && !paymentMethods.some((method) => method.id === draft.paymentMethodId)) {
        notify('決済方法を選んでください', 'error')
        return false
      }
      const previous = draft.editingId ? await db.recurringTemplates.get(draft.editingId) : undefined
      await db.recurringTemplates.put({
        id: draft.editingId ?? newId(),
        title,
        amountYen,
        category: draft.category || DEFAULT_TITLE,
        type: draft.type === TYPE_INCOME ? TYPE_INCOME : TYPE_EXPENSE,
        paymentMethodId: draft.type === TYPE_INCOME ? '' : draft.paymentMethodId,
        dayOfMonth: draft.dayOfMonth,
        active: draft.active,
        autoPostFromMillis: automaticStart(draft.autoPost, draft.active, previous, new Date()),
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(draft.editingId ? '定期項目を更新しました' : '定期項目を追加しました')
      autoSync()
      if (!account?.token) await recordDueItems()
      return true
    },
    [account, autoSync, notify, paymentMethods, recordDueItems, reload],
  )

  /** 手動のままの項目をまとめて自動登録に切り替える。今日より前の登録日の分はさかのぼらない。 */
  const automateRecurringTemplates = useCallback(async () => {
    await db.transaction('rw', db.recurringTemplates, async () => {
      const manual = await db.recurringTemplates.filter((row) => !row.deleted && row.active && !row.autoPostFromMillis).toArray()
      await db.recurringTemplates.bulkPut(manual.map((row) => ({
        ...row, autoPostFromMillis: automaticStart(true, true, row, new Date()), updatedAt: now(),
      })))
    })
    await reload()
    notify('これからの登録日に自動で登録します')
    autoSync()
    if (!account?.token) await recordDueItems()
  }, [account, autoSync, notify, recordDueItems, reload])

  const deleteRecurringTemplate = useCallback(
    async (template: RecurringTemplate) => {
      await db.recurringTemplates.put({ ...template, deleted: true, updatedAt: now() })
      await reload()
      notify('定期項目を削除しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  const recurringRegistered = useCallback(
    (templateId: string, year: number, targetMonth: number) =>
      expenses.some((expense) => expense.source === recurringSource(templateId, year, targetMonth) && !expense.deleted),
    [expenses],
  )

  const applyPlanning = useCallback(async (operation: () => Promise<BulkPlanningResult>, label: string) => {
    try {
      const result = await operation()
      if (result.added) {
        await reload()
        autoSync()
      }
      notify(`${label}を${result.added}件登録しました${result.skipped ? `（登録済み・変更などで${result.skipped}件を除外）` : ''}`)
      return result
    } catch {
      notify('登録できませんでした。内容を確認して再度お試しください', 'error')
      return false as const
    }
  }, [autoSync, notify, reload])

  const copyBudgets = useCallback((source: string, target: string, reviewed: Budget[]) =>
    applyPlanning(() => copyMissingBudgets(source, target, reviewed, account?.uid), '予算'), [account?.uid, applyPlanning])

  const registerRecurringTemplates = useCallback((reviewed: RecurringTemplate[], year: number, targetMonth: number) =>
    applyPlanning(() => postRecurring(reviewed, year, targetMonth, 'batch'), '定期項目'), [applyPlanning])

  const registerRecurringTemplate = useCallback(
    async (template: RecurringTemplate, year: number, targetMonth: number, reviewedEquivalent?: Expense) => {
      try {
        const result = await postRecurring([template], year, targetMonth, { reviewedEquivalent })
        if (!result.added) {
          notify('登録済みか、内容が変わりました。決済方法と残高もご確認ください', 'error')
          return false
        }
        await reload()
        notify(`${template.title}を${targetMonth}月分として登録しました`)
        autoSync()
        return true
      } catch {
        notify('定期項目を登録できませんでした', 'error')
        return false
      }
    },
    [autoSync, notify, reload],
  )

  // ---------------- 予算 ----------------

  const saveBudget = useCallback(
    async (monthKey: string, category: string, amountYen: number) => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey) || !isPlanningAmount(amountYen)) {
        notify('予算額を入力してください', 'error')
        return false
      }
      const existing = budgets.find(
        (budget) => budget.monthKey === monthKey && budget.category === category,
      )
      // サーバーではIDが全ユーザー共通の主キーなので、ユーザーUIDも含める。
      // ログイン前に作る場合はUUIDを使い、別ユーザーとの衝突を避ける。
      const id = existing?.id ?? newBudgetId(account?.uid, monthKey, category)
      await db.budgets.put({ id, monthKey, category, amountYen, updatedAt: now(), deleted: false })
      await reload()
      notify('予算を保存しました')
      autoSync()
      return true
    },
    [account?.uid, autoSync, budgets, notify, reload],
  )

  const deleteBudget = useCallback(
    async (budget: Budget) => {
      await db.budgets.put({ ...budget, deleted: true, updatedAt: now() })
      await reload()
      notify('予算を削除しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

  // ---------------- カード請求 ----------------

  const saveCardStatement = useCallback(
    async (draft: CardStatementDraft) => {
      const actualAmountYen = Number(draft.actualAmountYen)
      if (!draft.actualAmountYen.trim() || !draft.paymentMethodId || !Number.isSafeInteger(actualAmountYen) || actualAmountYen < 0 || actualAmountYen > 2_000_000_000 || !Number.isFinite(new Date(draft.withdrawalAtMillis).getTime()) || draft.status === 'paid' && !Number.isFinite(new Date(draft.paidAtMillis ?? draft.withdrawalAtMillis).getTime())) {
        notify('カードの確定請求額を入力してください', 'error')
        return false
      }
      if (draft.cashAccountId && !cashAccounts.some((row) => row.id === draft.cashAccountId)) { notify('口座を選び直してください', 'error'); return false }
      const id = `statement:${draft.paymentMethodId}:${draft.withdrawalAtMillis}`
      await db.cardStatements.put({
        id,
        paymentMethodId: draft.paymentMethodId,
        withdrawalAtMillis: draft.withdrawalAtMillis,
        actualAmountYen,
        status: draft.status,
        cashAccountId: draft.cashAccountId ?? '',
        paidAtMillis: draft.status === 'paid' ? draft.paidAtMillis ?? draft.withdrawalAtMillis : 0,
        note: draft.note.trim(),
        updatedAt: now(),
        deleted: false,
      })
      await reload()
      notify(draft.status === 'paid' ? '支払済みにしました' : '請求額を確定しました')
      autoSync()
      return true
    },
    [autoSync, cashAccounts, notify, reload],
  )

  const deleteCardStatement = useCallback(
    async (statement: CardStatement) => {
      await db.cardStatements.put({ ...statement, deleted: true, updatedAt: now() })
      await reload()
      notify('請求額を予定表示に戻しました')
      autoSync()
    },
    [autoSync, notify, reload],
  )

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

  const exportCsv = useCallback(() => {
    const methodNames = new Map(paymentMethods.map((method) => [method.id, method.name]))
    const rows = [
      ['日時', '種類', 'タイトル', '金額（円）', '品目', '決済方法'],
      ...[...expenses]
        .sort((a, b) => b.purchasedAtMillis - a.purchasedAtMillis)
        .map((expense) => [
          new Date(expense.purchasedAtMillis).toLocaleString('ja-JP'),
          expense.type === TYPE_INCOME ? '収入' : '支出',
          expense.title,
          expense.amountYen,
          expense.category,
          methodNames.get(expense.paymentMethodId) ?? '',
        ]),
      ...expenseRefunds.map((row) => [new Date(row.refundedAtMillis).toLocaleString('ja-JP'), '返金（支出減額）', expenses.find((expense) => expense.id === row.expenseId)?.title ?? row.note, -row.amountYen, row.category, methodNames.get(row.paymentMethodId) ?? '']),
      ...accountTransfers.map((row) => [new Date(row.transferredAtMillis).toLocaleString('ja-JP'), '振替（収支対象外）', row.note, row.amountYen, '', `${cashAccounts.find((a) => a.id === row.fromAccountId)?.name ?? ''} → ${cashAccounts.find((a) => a.id === row.toAccountId)?.name ?? ''}`]),
    ]
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    void exportFile(csv, `kakeibo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.csv`, 'text/csv;charset=utf-8')
      .then(() => notify('CSVの保存・共有を終了しました')).catch(() => notify('CSVを保存・共有できませんでした', 'error'))
  }, [accountTransfers, cashAccounts, expenseRefunds, expenses, notify, paymentMethods])

  const exportJson = useCallback(() => {
    const payload = {
      app: 'kakeibo',
      version: BACKUP_VERSION,
      cashAccounts, accountTransfers, expenseRefunds,
      expenses: expenses.map((e) => ({
        id: e.id,
        title: e.title,
        amountYen: e.amountYen,
        purchasedAtMillis: e.purchasedAtMillis,
        category: e.category,
        source: e.source,
        type: e.type,
        paymentMethodId: e.paymentMethodId,
        cashAccountId: e.cashAccountId ?? '',
      })),
      members: members.map(({ id, name, linkedUid }) => ({ id, name, linkedUid })),
      categories: categories.map(({ id, name, position }) => ({ id, name, position })),
      expenseSplits: splits.map(({ id, expenseId, memberId, amountYen }) => ({
        id,
        expenseId,
        memberId,
        amountYen,
      })),
      settlements: settlements.map(({ id, memberId, amountYen, dateMillis, cashAccountId }) => ({
        cashAccountId: cashAccountId ?? '',
        id,
        memberId,
        amountYen,
        dateMillis,
      })),
      paymentMethods: paymentMethods.map(
        ({ id, name, type, closingDay, paymentDay, cardLastFour, cashAccountId, paymentNetworks }) => ({
          id,
          name,
          type,
          closingDay,
          paymentDay,
          cardLastFour: cardLastFour ?? '',
          paymentNetworks: normalizePaymentNetworks(paymentNetworks),
          cashAccountId: cashAccountId ?? '',
        }),
      ),
      prepaidCharges: prepaidCharges.map(
        ({
          id,
          prepaidMethodId,
          fundingMethodId,
          amountYen,
          chargedAtMillis,
          note,
          cashAccountId,
        }) => ({
          id,
          prepaidMethodId,
          fundingMethodId,
          amountYen,
          chargedAtMillis,
          note,
          cashAccountId: cashAccountId ?? '',
        }),
      ),
      recurringTemplates: recurringTemplates.map(
        ({ id, title, amountYen, category, type, paymentMethodId, dayOfMonth, active, autoPostFromMillis }) => ({
          id,
          title,
          amountYen,
          category,
          type,
          paymentMethodId,
          dayOfMonth,
          active,
          autoPostFromMillis: autoPostFromMillis ?? 0,
        }),
      ),
      budgets: budgets.map(({ id, monthKey, category, amountYen }) => ({
        id,
        monthKey,
        category,
        amountYen,
      })),
      cardStatements: cardStatements.map(
        ({ id, paymentMethodId, withdrawalAtMillis, actualAmountYen, status, note, cashAccountId, paidAtMillis }) => ({
          id,
          paymentMethodId,
          withdrawalAtMillis,
          actualAmountYen,
          status,
          note,
          cashAccountId: cashAccountId ?? '', paidAtMillis: paidAtMillis ?? 0,
        }),
      ),
    }
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    void exportFile(JSON.stringify(payload, null, 2), `kakeibo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`, 'application/json')
      .then(() => notify('バックアップの保存・共有を終了しました')).catch(() => notify('バックアップを保存・共有できませんでした', 'error'))
  }, [cashAccounts, accountTransfers, expenseRefunds, budgets, cardStatements, categories, expenses, members, notify, paymentMethods, prepaidCharges, recurringTemplates, settlements, splits])

  const importJson = useCallback(
    async (preview: BackupPreview) => {
      try {
        const { replace, full: isFullBackup, rows } = preview
        const items = rows.expenses
        const ts = now()
        const expenseRows: Expense[] = items.map((o: Record<string, unknown>) => ({
          id: String(o.id ?? newId()),
          title: String(o.title ?? DEFAULT_TITLE),
          amountYen: Number(o.amountYen ?? 0),
          purchasedAtMillis: Number(o.purchasedAtMillis ?? ts),
          category: String(o.category ?? DEFAULT_TITLE),
          source: String(o.source ?? 'manual'),
          type: String(o.type ?? TYPE_EXPENSE),
          paymentMethodId: String(o.paymentMethodId ?? ''),
          cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
          updatedAt: ts,
          deleted: false,
        }))
        const objects = (key: keyof BackupPreview['rows']) => rows[key] ?? []
        const memberRows: Member[] = objects('members').map((o) => ({
          id: String(o.id ?? newId()),
          name: String(o.name ?? ''),
          linkedUid: '', // Sharing permissions are server-owned, never imported from a file.
          updatedAt: ts,
          deleted: false,
        }))
        const categoryRows: Category[] = objects('categories').map((o) => ({
          id: String(o.id ?? newId()),
          name: String(o.name ?? DEFAULT_TITLE),
          position: Number(o.position ?? 0),
          updatedAt: ts,
          deleted: false,
        }))
        const splitRows: ExpenseSplit[] = objects('expenseSplits').map((o) => ({
          id: String(o.id ?? newId()),
          expenseId: String(o.expenseId ?? ''),
          memberId: String(o.memberId ?? ''),
          amountYen: Number(o.amountYen ?? 0),
          updatedAt: ts,
          deleted: false,
        }))
        const settlementRows: Settlement[] = objects('settlements').map((o) => ({
          id: String(o.id ?? newId()),
          memberId: String(o.memberId ?? ''),
          amountYen: Number(o.amountYen ?? 0),
          dateMillis: Number(o.dateMillis ?? ts),
          cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId ?? ''),
          updatedAt: ts,
          deleted: false,
        }))
        const paymentMethodRows: PaymentMethod[] = objects('paymentMethods').map(
          (o) => {
            const rawType = String(o.type ?? 'other')
            const type = PAYMENT_TYPES.includes(rawType as PaymentType)
              ? (rawType as PaymentType)
              : 'other'
            if (o.paymentNetworks !== undefined && !validPaymentNetworks(o.paymentNetworks)) {
              throw new Error('バックアップのタッチ決済情報が不正です。ファイルを確認してください')
            }
            return {
              id: String(o.id ?? newId()),
              name: String(o.name ?? ''),
              type,
              closingDay: Number(o.closingDay ?? 0),
              paymentDay: Number(o.paymentDay ?? 0),
              cardLastFour: /^([0-9]{4})?$/.test(String(o.cardLastFour ?? '')) ? String(o.cardLastFour ?? '') : '',
              paymentNetworks: ['credit', 'debit', 'prepaid'].includes(type) ? normalizePaymentNetworks(o.paymentNetworks) : [],
              paymentNetworksKnown: o.paymentNetworks !== undefined,
              cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
              updatedAt: ts,
              deleted: false,
            }
          },
        )
        const prepaidChargeRows: PrepaidCharge[] = objects('prepaidCharges').map(
          (o) => ({
            id: String(o.id ?? newId()),
            prepaidMethodId: String(o.prepaidMethodId ?? ''),
            fundingMethodId: String(o.fundingMethodId ?? ''),
            amountYen: Number(o.amountYen ?? 0),
            chargedAtMillis: Number(o.chargedAtMillis ?? ts),
            cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
            note: String(o.note ?? ''),
            updatedAt: ts,
            deleted: false,
          }),
        )
        const recurringTemplateRows: RecurringTemplate[] = objects('recurringTemplates').map(
          (o) => ({
            id: String(o.id ?? newId()),
            title: String(o.title ?? DEFAULT_TITLE),
            amountYen: Number(o.amountYen ?? 0),
            category: String(o.category ?? DEFAULT_TITLE),
            type: String(o.type ?? TYPE_EXPENSE),
            paymentMethodId: String(o.paymentMethodId ?? ''),
            dayOfMonth: Number(o.dayOfMonth ?? 1),
            active: Boolean(o.active ?? true),
            autoPostFromMillis: Number(o.autoPostFromMillis ?? 0) || 0,
            updatedAt: ts,
            deleted: false,
          }),
        )
        const budgetRows: Budget[] = objects('budgets').map((o) => ({
          id: String(o.id ?? newId()),
          monthKey: String(o.monthKey ?? ''),
          category: String(o.category ?? ''),
          amountYen: Number(o.amountYen ?? 0),
          updatedAt: ts,
          deleted: false,
        }))
        const cardStatementRows: CardStatement[] = objects('cardStatements').map((o) => ({
          id: String(o.id ?? newId()),
          paymentMethodId: String(o.paymentMethodId ?? ''),
          withdrawalAtMillis: Number(o.withdrawalAtMillis ?? ts),
          actualAmountYen: Number(o.actualAmountYen ?? 0),
          status: String(o.status ?? 'confirmed') === 'paid' ? 'paid' : 'confirmed',
          cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
          paidAtMillis: o.paidAtMillis === undefined ? undefined : Number(o.paidAtMillis),
          note: String(o.note ?? ''),
          updatedAt: ts,
          deleted: false,
        }))

        const cashAccountRows: CashAccount[] = objects('cashAccounts').map((o) => ({ id: String(o.id ?? newId()), name: String(o.name ?? ''), kind: o.kind === 'wallet' ? 'wallet' : o.kind === 'other' ? 'other' : 'bank', openingBalanceYen: Number(o.openingBalanceYen ?? 0), openedAtMillis: Number(o.openedAtMillis ?? ts), updatedAt: ts, deleted: false }))
        const transferRows: AccountTransfer[] = objects('accountTransfers').map((o) => ({ id: String(o.id ?? newId()), fromAccountId: String(o.fromAccountId ?? ''), toAccountId: String(o.toAccountId ?? ''), amountYen: Number(o.amountYen ?? 0), transferredAtMillis: Number(o.transferredAtMillis ?? ts), note: String(o.note ?? ''), updatedAt: ts, deleted: false }))
        const refundRows: ExpenseRefund[] = objects('expenseRefunds').map((o) => ({ id: String(o.id ?? newId()), expenseId: String(o.expenseId ?? ''), amountYen: Number(o.amountYen ?? 0), refundedAtMillis: Number(o.refundedAtMillis ?? ts), category: String(o.category ?? DEFAULT_TITLE), paymentMethodId: String(o.paymentMethodId ?? ''), cashAccountId: String(o.cashAccountId ?? ''), cardWithdrawalAtMillis: Number(o.cardWithdrawalAtMillis ?? 0), note: String(o.note ?? ''), updatedAt: ts, deleted: false }))

        await db.transaction(
          'rw',
          [
            db.expenses,
            db.members,
            db.categories,
            db.expenseSplits,
            db.settlements,
            db.paymentMethods,
            db.prepaidCharges,
            db.recurringTemplates,
            db.budgets,
            db.cardStatements,
            db.cashAccounts, db.accountTransfers, db.expenseRefunds,
          ],
          async () => {
            if (replace) {
              if (preview.version < BACKUP_VERSION) requireCompatibleReplacement(preview, await readSyncSnapshot())
              const [allExpenses, allSplits] = await Promise.all([
                db.expenses.toArray(),
                db.expenseSplits.toArray(),
              ])
              if (allExpenses.length)
                await db.expenses.bulkPut(
                  allExpenses.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                )
              if (allSplits.length)
                await db.expenseSplits.bulkPut(
                  allSplits.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                )
              if (isFullBackup) {
                for (const table of [db.cashAccounts, db.accountTransfers, db.expenseRefunds]) {
                  const rows = await table.toArray()
                  if (rows.length) await (table as import('dexie').Table<import('./types').SyncBase, string>).bulkPut(rows.map((row) => ({ ...row, deleted: true, updatedAt: ts })))
                }
                const [allMembers, allCategories, allSettlements, allMethods, allCharges, allRecurring, allBudgets, allStatements] =
                  await Promise.all([
                    db.members.toArray(),
                    db.categories.toArray(),
                    db.settlements.toArray(),
                    db.paymentMethods.toArray(),
                    db.prepaidCharges.toArray(),
                    db.recurringTemplates.toArray(),
                    db.budgets.toArray(),
                    db.cardStatements.toArray(),
                  ])
                if (allMembers.length)
                  await db.members.bulkPut(
                    allMembers.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allCategories.length)
                  await db.categories.bulkPut(
                    allCategories.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allSettlements.length)
                  await db.settlements.bulkPut(
                    allSettlements.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allMethods.length)
                  await db.paymentMethods.bulkPut(
                    allMethods.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allCharges.length)
                  await db.prepaidCharges.bulkPut(
                    allCharges.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allRecurring.length)
                  await db.recurringTemplates.bulkPut(
                    allRecurring.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allBudgets.length)
                  await db.budgets.bulkPut(
                    allBudgets.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
                if (allStatements.length)
                  await db.cardStatements.bulkPut(
                    allStatements.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
                  )
              }
            }
            // Legacy files must not silently clear the new historical account snapshots.
            for (const [table, rows] of [[db.expenses, expenseRows], [db.settlements, settlementRows], [db.paymentMethods, paymentMethodRows], [db.prepaidCharges, prepaidChargeRows], [db.cardStatements, cardStatementRows]] as const) {
              for (const row of rows) {
                const existing = await table.get(row.id)
                if (row.cashAccountId === undefined && (table !== db.settlements || existing?.cashAccountId !== undefined)) {
                  row.cashAccountId = existing?.cashAccountId ?? ''
                }
                if ('paidAtMillis' in row && row.paidAtMillis === undefined && existing && 'paidAtMillis' in existing) row.paidAtMillis = existing.paidAtMillis
              }
            }
            if (expenseRows.length) await db.expenses.bulkPut(expenseRows)
            if (memberRows.length) await db.members.bulkPut(memberRows)
            if (categoryRows.length) await db.categories.bulkPut(categoryRows)
            if (splitRows.length) await db.expenseSplits.bulkPut(splitRows)
            if (settlementRows.length) await db.settlements.bulkPut(settlementRows)
            if (paymentMethodRows.length)
              await db.paymentMethods.bulkPut(paymentMethodRows)
            if (prepaidChargeRows.length)
              await db.prepaidCharges.bulkPut(prepaidChargeRows)
            if (recurringTemplateRows.length)
              await db.recurringTemplates.bulkPut(recurringTemplateRows)
            if (budgetRows.length) await db.budgets.bulkPut(budgetRows)
            if (cardStatementRows.length)
              await db.cardStatements.bulkPut(cardStatementRows)
            if (cashAccountRows.length) await db.cashAccounts.bulkPut(cashAccountRows)
            if (transferRows.length) await db.accountTransfers.bulkPut(transferRows)
            if (refundRows.length) await db.expenseRefunds.bulkPut(refundRows)
            validateFinance(await readSyncSnapshot())
          },
        )
        await seedPaymentMethodsIfEmpty()
        await reload()
        notify(`取り込みが完了しました（収支明細${expenseRows.length}件）`)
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
