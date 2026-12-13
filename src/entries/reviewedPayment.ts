import { db, type KakeiboDB } from '../db.ts'
import { sameRecord } from '../sync/records.ts'
import { listCategoryNames } from '../domain/categories.ts'
import { DEFAULT_TITLE, TYPE_EXPENSE, type Expense, type PaymentMethod } from '../types.ts'
import { findDuplicateExpenses } from './draft.ts'
import { DuplicateFinancialMessageError, writeExpense } from './persistence.ts'

/** Each reviewed item must still be safe to save after earlier items and concurrent syncs. */
export async function writeReviewedPayment(
  expense: Expense,
  reviewedMethod: PaymentMethod,
  stillOwner: () => boolean,
  database: KakeiboDB = db,
) {
  const rejectChanged = () => { throw new Error('候補または支払い方法が変わりました。再度ご確認ください。') }
  if (!stillOwner() || expense.type !== TYPE_EXPENSE || expense.deleted ||
    !/^financial-message:v1:[0-9a-f]{64}$/.test(expense.source) ||
    !Number.isSafeInteger(expense.amountYen) || expense.amountYen <= 0 || expense.amountYen > 2_000_000_000 ||
    !Number.isSafeInteger(expense.purchasedAtMillis) || !Number.isFinite(new Date(expense.purchasedAtMillis).getTime())) rejectChanged()
  return database.transaction('rw', [
    database.expenses, database.expenseSplits, database.expenseRefunds, database.paymentMethods, database.cashAccounts, database.categories,
  ], async () => {
    const categories = listCategoryNames(await database.categories.toArray(), TYPE_EXPENSE, DEFAULT_TITLE)
    if (!categories.includes(expense.category)) rejectChanged()
    const method = await database.paymentMethods.get(expense.paymentMethodId)
    if (!method || method.deleted || !['credit', 'debit'].includes(method.type) ||
      !sameRecord(method, reviewedMethod) || (expense.cashAccountId || '') !== (method.type === 'debit' ? method.cashAccountId || '' : '')) {
      return rejectChanged()
    }
    if (expense.cashAccountId) {
      const account = await database.cashAccounts.get(expense.cashAccountId)
      if (!account || account.deleted) rejectChanged()
    }
    const date = new Date(expense.purchasedAtMillis)
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
    const rows = await database.expenses.where('purchasedAtMillis').between(start, end, true, false).toArray()
    const draft = { ...expense, editingId: null, amountYen: String(expense.amountYen), splits: [] }
    if (findDuplicateExpenses(draft, rows).length || await database.expenses.get(expense.id)) throw new DuplicateFinancialMessageError()
    if (!stillOwner()) rejectChanged()
    const result = await writeExpense(expense, [], database)
    if (!stillOwner()) rejectChanged()
    return result
  })
}
