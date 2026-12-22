import type {
  Budget, CardStatement, Category, Debt, Expense, ExpenseSplit, Member,
  PaymentMethod, PrepaidCharge, RecurringTemplate, Settlement,
  CashAccount, AccountTransfer, ExpenseRefund, SplitInvitation,
} from '../types.ts'

export interface SyncTables {
  cashAccounts: CashAccount[]
  accountTransfers: AccountTransfer[]
  expenseRefunds: ExpenseRefund[]
  expenses: Expense[]
  members: Member[]
  categories: Category[]
  expenseSplits: ExpenseSplit[]
  settlements: Settlement[]
  paymentMethods: PaymentMethod[]
  prepaidCharges: PrepaidCharge[]
  recurringTemplates: RecurringTemplate[]
  budgets: Budget[]
  cardStatements: CardStatement[]
}

export const SYNC_TABLE_NAMES = [
  'expenses', 'members', 'categories', 'expenseSplits', 'settlements',
  'paymentMethods', 'prepaidCharges', 'recurringTemplates', 'budgets', 'cardStatements',
  'cashAccounts', 'accountTransfers', 'expenseRefunds',
] as const satisfies readonly (keyof SyncTables)[]

export interface SyncResult {
  settlementAccountsSupported: boolean
  /** 端末間の矛盾を直した内容 */
  notices: string[]
  serverTime: number
  /** Where the next sync continues; '' when the server always answers in full. */
  cursor: string
  /** The answer covers every record, not only recent changes. */
  full: boolean
  changes: SyncTables
  debts: Debt[]
  invitations: SplitInvitation[]
}
