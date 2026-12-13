import type { Budget, Expense, RecurringTemplate } from '../types'

export type BulkPlanningResult = { added: number; skipped: number }

export const monthKeyOf = (year: number, month: number) =>
  `${year}-${String(month).padStart(2, '0')}`

export const recurringSource = (templateId: string, year: number, month: number) =>
  `recurring:${templateId}:${monthKeyOf(year, month)}`

export const isPlanningAmount = (amount: number) =>
  Number.isSafeInteger(amount) && amount > 0 && amount <= 2_000_000_000

export function recurringDueDate(year: number, month: number, dayOfMonth: number) {
  const lastDay = new Date(year, month, 0).getDate()
  return new Date(year, month - 1, Math.min(dayOfMonth, lastDay), 12)
}

export function isRecurringDue(year: number, month: number, dayOfMonth: number, today: Date) {
  const endOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  return recurringDueDate(year, month, dayOfMonth) < endOfToday
}

const comparableTitle = (title: string) => title.normalize('NFKC').trim().toLowerCase()

export function findEquivalentRecurringEntry(template: RecurringTemplate, expenses: readonly Expense[], year: number, month: number) {
  const start = new Date(year, month - 1, 1).getTime()
  const end = new Date(year, month, 1).getTime()
  const title = comparableTitle(template.title)
  return expenses.find((expense) =>
    !expense.deleted && !expense.source?.startsWith('recurring:') &&
    expense.purchasedAtMillis >= start && expense.purchasedAtMillis < end &&
    expense.type === template.type && expense.amountYen === template.amountYen &&
    comparableTitle(expense.title) === title,
  )
}

export function buildBudgetCopyPlan(budgets: readonly Budget[], sourceMonthKey: string, targetMonthKey: string) {
  const source = new Map<string, Budget>()
  const existingCategories = new Set<string>()
  for (const budget of budgets) {
    if (budget.deleted) continue
    if (budget.monthKey === targetMonthKey) existingCategories.add(budget.category)
    if (budget.monthKey !== sourceMonthKey || !isPlanningAmount(budget.amountYen)) continue
    const previous = source.get(budget.category)
    if (!previous || budget.updatedAt > previous.updatedAt || (budget.updatedAt === previous.updatedAt && budget.id < previous.id)) {
      source.set(budget.category, budget)
    }
  }
  const rows = [...source.values()].sort((a, b) => a.category.localeCompare(b.category, 'ja'))
  return {
    eligible: rows.filter((budget) => !existingCategories.has(budget.category)),
    existing: rows.filter((budget) => existingCategories.has(budget.category)),
  }
}
