import { type MfaChallenge, apiRegister, type EmailVerificationChallenge, type OcrResult } from '../api'
import type { ExpenseDraft } from '../entries/draft'
import type { BulkPlanningResult } from '../domain/planning'
import type { BackupPreview } from '../finance/backup'
import { DEFAULT_CASH_METHOD_ID } from '../db'
import type { PaymentNetwork } from '../paymentNetworks'
import { DEFAULT_TITLE, now, type Account, type CashAccount, type AccountTransfer, type ExpenseRefund, type SplitInvitation, type Budget, type CardStatement, type CardStatementStatus, type Category, type CardWithdrawal, type Debt, type Expense, type ExpenseSplit, type Member, type MemberBalance, type MonthlySummary, type PaymentMethod, type PaymentType, type PrepaidBalance, type PrepaidCharge, type RecurringTemplate, type Settlement } from '../types'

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

export interface Store {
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
