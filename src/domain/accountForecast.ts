import { accountLedger } from '../finance/ledger.ts'
import type { AccountTransfer, CardStatement, CardWithdrawal, CashAccount, Expense, ExpenseRefund, PaymentMethod, PrepaidCharge, Settlement } from '../types.ts'
import { buildWithdrawalSchedule, withdrawalKey } from './paymentOverview.ts'

type EventStatus = 'recorded' | 'confirmed' | 'estimated'

interface ForecastEvent {
  id: string
  date: number
  title: string
  amountYen: number
  status: EventStatus
  accountId?: string
}

interface ForecastData {
  settlements?: Settlement[]
  cashAccounts: CashAccount[]
  expenses: Expense[]
  prepaidCharges: PrepaidCharge[]
  cardStatements: CardStatement[]
  accountTransfers: AccountTransfer[]
  expenseRefunds: ExpenseRefund[]
  cardWithdrawals: CardWithdrawal[]
  paymentMethods: PaymentMethod[]
}

interface BalancePoint {
  date: number
  balance: number
}

interface AccountForecast {
  account: CashAccount
  startBalance: number | undefined
  endBalance: number
  firstShortage?: { date: number; amountYen: number }
}

const dayStart = (timestamp: number) => {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Keep the cash ledger and the scheduled card entries on the same statement revision. */
function activeStatements(rows: CardStatement[]) {
  const latest = new Map<string, CardStatement>()
  for (const row of rows) {
    if (row.deleted) continue
    const key = withdrawalKey(row.paymentMethodId, row.withdrawalAtMillis)
    const previous = latest.get(key)
    if (!previous || previous.updatedAt <= row.updatedAt) latest.set(key, row)
  }
  return latest
}

export function buildAccountForecast(data: ForecastData, asOf: number, year: number, monthIndex: number) {
  const today = dayStart(asOf)
  const monthStart = new Date(year, monthIndex, 1).getTime()
  const start = Math.max(today, monthStart)
  const end = new Date(year, monthIndex + 1, 0).getTime()
  const endExclusive = new Date(year, monthIndex + 1, 1).getTime()
  const accounts = data.cashAccounts.filter((account) => !account.deleted && account.openedAtMillis < endExclusive)
  const accountsById = new Map(accounts.map((account) => [account.id, account]))
  const methods = data.paymentMethods.filter((method) => !method.deleted)
  const methodsById = new Map(methods.map((method) => [method.id, method]))
  const statementsByKey = activeStatements(data.cardStatements)
  const statements = [...statementsByKey.values()]
  const schedule = buildWithdrawalSchedule(data.cardWithdrawals, statements, methods)
  const events: ForecastEvent[] = []
  const overdue: ForecastEvent[] = []

  for (const row of schedule) {
    if (row.status === 'paid' || row.amountYen <= 0 || row.withdrawalAtMillis >= endExclusive) continue
    const id = withdrawalKey(row.methodId, row.withdrawalAtMillis)
    const statement = statementsByKey.get(id)
    const accountId = statement ? statement.cashAccountId : methodsById.get(row.methodId)?.cashAccountId
    const account = accountId === undefined ? undefined : accountsById.get(accountId)
    const date = dayStart(row.withdrawalAtMillis)
    const event = {
      id: `withdrawal:${id}`, date, title: row.methodName, amountYen: -row.amountYen, status: row.status,
      accountId: account && account.openedAtMillis <= row.withdrawalAtMillis ? account.id : undefined,
    }
    // An unsettled past date doesn't indicate when the funds will actually leave the account.
    if (date < today) overdue.push(event)
    else events.push(event)
  }

  const balances = new Map<string, number>()
  const changes = new Map<number, Map<string, number>>()
  const addChange = (date: number, accountId: string, amountYen: number) => {
    const day = dayStart(date)
    const daily = changes.get(day) ?? new Map<string, number>()
    daily.set(accountId, (daily.get(accountId) ?? 0) + amountYen)
    changes.set(day, daily)
  }

  for (const account of accounts) {
    const opened = account.openedAtMillis <= asOf
    const { entries } = accountLedger(account, data.expenses, data.prepaidCharges, statements, data.accountTransfers, data.expenseRefunds, endExclusive - 1, data.settlements)
    if (opened) balances.set(account.id, account.openingBalanceYen)
    else addChange(account.openedAtMillis, account.id, account.openingBalanceYen)
    for (const entry of entries) {
      if (entry.date <= asOf) {
        balances.set(account.id, balances.get(account.id)! + entry.amountYen)
      } else if (entry.amountYen !== 0) {
        const date = dayStart(entry.date)
        addChange(date, account.id, entry.amountYen)
        events.push({ id: `${account.id}:${entry.id}`, date, title: entry.label.trim(), amountYen: entry.amountYen, status: 'recorded', accountId: account.id })
      }
    }
  }

  // Future dated records can still be listed when no account ledger includes them.
  const addUnassignedRecord = (id: string, date: number, title: string, amountYen: number, accountId?: string) => {
    if (date <= asOf || date >= endExclusive || amountYen === 0) return
    const account = accountId ? accountsById.get(accountId) : undefined
    if (account && account.openedAtMillis <= date) return
    events.push({ id, date: dayStart(date), title, amountYen, status: 'recorded' })
  }
  const leavesAccountDirectly = (methodId: string) => {
    const type = methodsById.get(methodId)?.type
    return type !== 'credit' && type !== 'prepaid'
  }
  for (const row of data.expenses) {
    if (row.deleted || (row.type === 'expense' && !leavesAccountDirectly(row.paymentMethodId))) continue
    addUnassignedRecord(`expense:${row.id}`, row.purchasedAtMillis, row.title, row.type === 'income' ? row.amountYen : -row.amountYen, row.cashAccountId)
  }
  for (const row of data.prepaidCharges) {
    if (row.deleted || !row.fundingMethodId || !leavesAccountDirectly(row.fundingMethodId)) continue
    addUnassignedRecord(`charge:${row.id}`, row.chargedAtMillis, 'プリペイドチャージ', -row.amountYen, row.cashAccountId)
  }
  for (const row of data.expenseRefunds) {
    if (row.deleted || !leavesAccountDirectly(row.paymentMethodId)) continue
    addUnassignedRecord(`refund:${row.id}`, row.refundedAtMillis, row.note || '返金', row.amountYen, row.cashAccountId)
  }
  for (const row of statements) {
    if (row.status !== 'paid') continue
    addUnassignedRecord(`statement:${row.id}`, row.paidAtMillis || row.withdrawalAtMillis, 'カード引き落とし', -row.actualAmountYen, row.cashAccountId)
  }

  for (const event of events) if (event.accountId && event.status !== 'recorded') {
    addChange(event.date, event.accountId, event.amountYen)
  }

  const dailyChanges = [...changes].sort(([a], [b]) => a - b)
  const applyChanges = (entries: Map<string, number>) => {
    for (const [id, value] of entries) balances.set(id, (balances.get(id) ?? 0) + value)
  }
  for (const [date, entries] of dailyChanges) if (date < start) applyChanges(entries)

  const total = () => [...balances.values()].reduce((sum, amount) => sum + amount, 0)
  const points: BalancePoint[] = [{ date: start, balance: total() }]
  const summaries: AccountForecast[] = accounts.map((account) => ({
    account, startBalance: balances.get(account.id), endBalance: 0,
  }))
  const summaryById = new Map(summaries.map((summary) => [summary.account.id, summary]))
  const noteShortage = (date: number, summary: AccountForecast, balance: number) => {
    if (balance < 0 && !summary.firstShortage) summary.firstShortage = { date, amountYen: -balance }
  }

  // All movements on a date are evaluated together, since bank posting order is unknown.
  if (!changes.has(start)) {
    for (const summary of summaries) noteShortage(start, summary, summary.startBalance ?? 0)
  }
  for (const [date, entries] of dailyChanges) if (date >= start) {
    applyChanges(entries)
    if (date === start) {
      for (const summary of summaries) noteShortage(date, summary, balances.get(summary.account.id) ?? 0)
    } else {
      for (const id of entries.keys()) noteShortage(date, summaryById.get(id)!, balances.get(id)!)
    }
    points.push({ date, balance: total() })
  }
  points.push({ date: end, balance: total() })

  for (const summary of summaries) summary.endBalance = balances.get(summary.account.id) ?? 0
  const shortage = summaries
    .flatMap(({ account, firstShortage }) => firstShortage ? [{ account, ...firstShortage }] : [])
    .sort((a, b) => a.date - b.date || b.amountYen - a.amountYen)[0]

  return {
    start, end, points, accounts: summaries, shortage,
    overdue: start === today ? overdue : [],
    events: events.filter((event) => event.date >= start).sort((a, b) => a.date - b.date || a.title.localeCompare(b.title, 'ja')),
  }
}
