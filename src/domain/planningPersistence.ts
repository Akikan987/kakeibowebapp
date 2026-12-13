import { db, type KakeiboDB } from '../db.ts'
import { sameRecord } from '../sync/records.ts'
import { newId, TYPE_EXPENSE, TYPE_INCOME, type Budget, type Expense, type RecurringTemplate } from '../types.ts'
import { buildBudgetCopyPlan, findEquivalentRecurringEntry, isPlanningAmount, isRecurringDue, recurringDueDate, recurringSource, type BulkPlanningResult } from './planning.ts'

const validMonth = (key: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key)
const counts = (reviewed: number, added: number): BulkPlanningResult => ({ added, skipped: reviewed - added })

/** Prefer the same deterministic keys as the single budget editor, but never replace an unrelated row. */
export function newBudgetId(owner: string | undefined, key: string, category: string) {
  const id = `budget:${owner || newId()}:${key}:${category || 'overall'}`
  return id.length > 128 || category === 'overall' ? newId() : id
}

export async function copyMissingBudgets(
  source: string, target: string, reviewed: Budget[], owner?: string, database: KakeiboDB = db,
) {
  if (!validMonth(source) || !validMonth(target) || source === target) throw new Error('コピーする月を確認してください')
  return database.transaction('rw', database.budgets, async () => {
    const all = await database.budgets.toArray()
    const { eligible } = buildBudgetCopyPlan(all, source, target)
    const selected = new Map(reviewed.map(b => [b.id, b]))
    const existing = new Map(all.map(b => [b.id, b]))
    const rows: Budget[] = []
    for (const row of eligible) {
      const snapshot = selected.get(row.id)
      if (!snapshot || !sameRecord(row, snapshot) || !isPlanningAmount(row.amountYen)) continue
      const id = newBudgetId(owner, target, row.category)
      const prior = existing.get(id)
      if (prior && (!prior.deleted || prior.monthKey !== target || prior.category !== row.category)) continue
      rows.push({ ...row, id, monthKey: target, updatedAt: Math.max(Date.now(), (prior?.updatedAt ?? 0) + 1) })
    }
    if (rows.length) await database.budgets.bulkPut(rows)
    return counts(reviewed.length, rows.length)
  })
}

/** Only write rows that still match the confirmation. Re-read in a single transaction across tabs. */
export async function postRecurring(
  reviewed: RecurringTemplate[], year: number, month: number, mode: 'batch' | { reviewedEquivalent?: Expense },
  database: KakeiboDB = db, today = new Date(),
) {
  if (!Number.isSafeInteger(year) || year < 1 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('対象月を確認してください')
  return database.transaction('rw', [database.recurringTemplates, database.expenses, database.paymentMethods, database.cashAccounts, database.prepaidCharges, database.expenseRefunds], async () => {
    const templates = await database.recurringTemplates.bulkGet(reviewed.map(t => t.id))
    const methods = new Map((await database.paymentMethods.toArray()).filter(row => !row.deleted).map(row => [row.id, row]))
    const accounts = new Set((await database.cashAccounts.toArray()).filter(row => !row.deleted).map(row => row.id))
    const expenses = await database.expenses.toArray()
    const priorById = new Map(expenses.map(e => [e.id, e]))
    const usedSources = new Set(expenses.filter(row => !row.deleted).map(row => row.source))
    const prepaid = new Map<string, number>()
    if (mode === 'batch' && templates.some(t => t && methods.get(t.paymentMethodId)?.type === 'prepaid')) {
      const change = (id: string, amount: number) => prepaid.set(id, (prepaid.get(id) ?? 0) + amount)
      for (const charge of await database.prepaidCharges.toArray()) if (!charge.deleted) {
        change(charge.prepaidMethodId, charge.amountYen)
        change(charge.fundingMethodId, -charge.amountYen)
      }
      for (const e of expenses) if (!e.deleted && e.type === TYPE_EXPENSE) change(e.paymentMethodId, -e.amountYen)
      for (const r of await database.expenseRefunds.toArray()) if (!r.deleted) change(r.paymentMethodId, r.amountYen)
    }
    const rows: Expense[] = []
    for (const [i, t] of templates.entries()) {
      if (!t?.active || t.deleted || !sameRecord(t, reviewed[i]) || !isPlanningAmount(t.amountYen) ||
        ![TYPE_INCOME, TYPE_EXPENSE].includes(t.type) || !Number.isInteger(t.dayOfMonth) || t.dayOfMonth < 1 || t.dayOfMonth > 31) continue
      const source = recurringSource(t.id, year, month)
      const prior = priorById.get(source)
      if (usedSources.has(source) || source.length > 128 || (prior && (!prior.deleted || prior.source !== source))) continue
      if (mode === 'batch' && !isRecurringDue(year, month, t.dayOfMonth, today)) continue
      const equivalent = findEquivalentRecurringEntry(t, expenses, year, month)
      if (equivalent && (mode === 'batch' || !mode.reviewedEquivalent || !sameRecord(mode.reviewedEquivalent, equivalent))) continue
      const method = t.type === TYPE_EXPENSE ? methods.get(t.paymentMethodId) : undefined
      if (t.type === TYPE_EXPENSE && !method) continue
      const account = method && !['prepaid', 'credit'].includes(method.type) ? method.cashAccountId || '' : ''
      if (account && !accounts.has(account)) continue
      // A historical manual entry can precede a top-up correction. Never do this in bulk.
      if (mode === 'batch' && method?.type === 'prepaid') {
        const balance = prepaid.get(method.id) ?? 0
        if (t.amountYen > balance) continue
        prepaid.set(method.id, balance - t.amountYen)
      }
      rows.push({
        id: source, source, amountYen: t.amountYen, title: t.title, type: t.type, category: t.category,
        purchasedAtMillis: recurringDueDate(year, month, t.dayOfMonth).getTime(),
        cashAccountId: account, paymentMethodId: method?.id ?? '',
        deleted: false, updatedAt: Math.max(Date.now(), (prior?.updatedAt ?? 0) + 1),
      })
      usedSources.add(source)
    }
    if (rows.length) await database.expenses.bulkPut(rows)
    return counts(reviewed.length, rows.length)
  })
}
