import { TYPE_EXPENSE, TYPE_INCOME, type Expense } from '../types.ts'

export type HistoryFilters = {
  query: string
  type: string
  category: string
  paymentMethodId: string
  from: string
  to: string
  minAmount: string
  maxAmount: string
  splitOnly: boolean
}

const normalizeSearch = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ja-JP')

export function filterHistoryEntries(
  expenses: readonly Expense[],
  { year, month }: { year: number; month: number },
  filters: HistoryFilters,
  paymentMethodName: (id: string) => string,
  splitSumOf: (id: string) => number,
): Expense[] {
  let start = new Date(year, month - 1, 1).getTime()
  let end = new Date(year, month, 1).getTime()
  if (filters.from || filters.to) {
    start = filters.from ? new Date(`${filters.from}T00:00:00`).getTime() : -Infinity
    const lastDay = filters.to ? new Date(`${filters.to}T00:00:00`) : null
    end = lastDay ? lastDay.setDate(lastDay.getDate() + 1) : Infinity
  }
  const minAmount = filters.minAmount === '' ? -Infinity : Number(filters.minAmount)
  const maxAmount = filters.maxAmount === '' ? Infinity : Number(filters.maxAmount)
  const query = normalizeSearch(filters.query).trim()
  const terms = query ? query.split(/\s+/) : []

  return expenses.filter((expense) => {
    if (!(expense.purchasedAtMillis >= start && expense.purchasedAtMillis < end)) return false
    if (filters.type && expense.type !== filters.type) return false
    if (filters.category && expense.category !== filters.category) return false
    if (filters.paymentMethodId && expense.paymentMethodId !== filters.paymentMethodId) return false
    if (expense.amountYen < minAmount || expense.amountYen > maxAmount) return false
    if (filters.splitOnly && splitSumOf(expense.id) <= 0) return false
    if (!terms.length) return true
    const searchable = normalizeSearch(`${expense.title} ${expense.category} ${paymentMethodName(expense.paymentMethodId)}`)
    return terms.every((term) => searchable.includes(term))
  })
}

export interface HistoryDay {
  dateMillis: number
  expenses: Expense[]
  expenseTotal: number
  incomeTotal: number
  hasExpense: boolean
}

/** Totals cover all matching records even when a day is only partly displayed. */
export function groupHistoryDays(expenses: Expense[], netAmount: (expense: Expense) => number, limit: number): HistoryDay[] {
  const days = new Map<number, HistoryDay>()
  const sorted = [...expenses].sort((left, right) => right.purchasedAtMillis - left.purchasedAtMillis)
  sorted.forEach((expense, index) => {
    const date = new Date(expense.purchasedAtMillis)
    const dateMillis = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    let day = days.get(dateMillis)
    if (!day) {
      day = { dateMillis, expenses: [], expenseTotal: 0, incomeTotal: 0, hasExpense: false }
      days.set(dateMillis, day)
    }
    if (expense.type === TYPE_EXPENSE) {
      day.hasExpense = true
      day.expenseTotal += netAmount(expense)
    }
    if (expense.type === TYPE_INCOME) day.incomeTotal += expense.amountYen
    if (index < limit) day.expenses.push(expense)
  })
  return [...days.values()].filter((day) => day.expenses.length > 0)
}
