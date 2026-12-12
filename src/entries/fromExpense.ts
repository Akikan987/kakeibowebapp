import { now, type Expense, type ExpenseSplit } from '../types.ts'
import type { ExpenseDraft } from './draft.ts'

export const entryFromExpense = (expense: Expense, splits: ExpenseSplit[], duplicate = false): ExpenseDraft => ({
  cashAccountId: duplicate ? undefined : expense.cashAccountId ?? '',
  editingId: duplicate ? null : expense.id,
  type: expense.type,
  title: expense.title,
  amountYen: String(expense.amountYen),
  category: expense.category,
  purchasedAtMillis: duplicate ? now() : expense.purchasedAtMillis,
  source: duplicate ? 'manual' : expense.source,
  paymentMethodId: expense.paymentMethodId,
  splits: splits
    .map((split) => ({ memberId: split.memberId, amount: String(split.amountYen) })),
})
