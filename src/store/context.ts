import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { Account, Budget, CardStatement, CashAccount, Category, Debt, Expense, ExpenseRefund, ExpenseSplit, Member, PaymentMethod, PrepaidCharge } from '../types'
import type { Store } from './contract'

export const LS_OFFLINE = 'kakeibo.offline'

type Setter<T> = Dispatch<SetStateAction<T>>

/** What the provider shares with the action hooks. Each hook takes only what it uses. */
export interface StoreContext {
  cashAccounts: CashAccount[]
  expenseRefunds: ExpenseRefund[]
  expenses: Expense[]
  members: Member[]
  categories: Category[]
  splits: ExpenseSplit[]
  paymentMethods: PaymentMethod[]
  prepaidCharges: PrepaidCharge[]
  cardStatements: CardStatement[]
  budgets: Budget[]
  settlementOwner: string | undefined
  account: Account | null
  setCategories: Setter<Category[]>
  setLoggingOut: Setter<boolean>
  setDebts: Setter<Debt[]>
  setAccount: Setter<Account | null>
  setOfflineMode: Setter<boolean>
  setLastSync: Setter<number>
  setHasPendingChanges: Setter<boolean>
  setSyncError: Setter<boolean>
  setMessage: Setter<Store['message']>
  logoutStarted: MutableRefObject<boolean>
  sessionEpoch: MutableRefObject<number>
  LS_LAST_SYNC: string
  LS_DIRTY: string
  clearLedgerView: () => void
  notify: (text: string, kind?: 'ok' | 'error') => void
  reload: () => Promise<void>
  autoSync: () => void
  recordDueItems: () => Promise<number>
}
