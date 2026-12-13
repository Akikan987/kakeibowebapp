import { MAX_ENTRY_YEN } from '../entries/amount.ts'
import type { buildAccountForecast } from './accountForecast.ts'

export type PurchaseForecast = Pick<ReturnType<typeof buildAccountForecast>, 'start' | 'end' | 'accounts' | 'events'>

type BalancePoint = { date: number; balance: number }
type SimulationResult = {
  date: number
  availableBalance: number
  balanceAfterPayment: number
  lowestBalance: BalancePoint
  firstShortage?: { date: number; amountYen: number }
} | { error: 'amount' | 'account' | 'date' | 'beforeOpening' }

export function simulatePurchase(forecast: PurchaseForecast, accountId: string, dateInput: string, amountYen: number): SimulationResult {
  if (!Number.isSafeInteger(amountYen) || amountYen <= 0 || amountYen > MAX_ENTRY_YEN) return { error: 'amount' }
  const summary = forecast.accounts.find(({ account }) => account.id === accountId)
  if (!summary) return { error: 'account' }

  const localDate = new Date(`${dateInput}T00:00:00`)
  const date = localDate.getTime()
  if (!(date >= forecast.start && date <= forecast.end) || localDate.toLocaleDateString('sv-SE') !== dateInput) return { error: 'date' }
  const openedAt = new Date(summary.account.openedAtMillis)
  const openingDay = new Date(openedAt.getFullYear(), openedAt.getMonth(), openedAt.getDate()).getTime()
  if (date < openingDay) return { error: 'beforeOpening' }

  // Use the same daily netting as the schedule. Pending card charges already have their withdrawal dates.
  const dailyChanges = new Map<number, number>()
  if (summary.startBalance === undefined) dailyChanges.set(openingDay, summary.account.openingBalanceYen)
  for (const event of forecast.events) {
    if (event.accountId !== accountId || event.date < forecast.start || event.date > forecast.end) continue
    dailyChanges.set(event.date, (dailyChanges.get(event.date) ?? 0) + event.amountYen)
  }
  const changes = [...dailyChanges].sort(([a], [b]) => a - b)
  let availableBalance = summary.startBalance ?? 0
  for (const [day, change] of changes) if (day <= date) availableBalance += change

  const balanceAfterPayment = availableBalance - amountYen
  let balance = balanceAfterPayment
  let lowestBalance = { date, balance }
  let firstShortage = balance < 0 ? { date, amountYen: -balance } : undefined
  for (const [day, change] of changes) {
    if (day <= date) continue
    balance += change
    if (balance < lowestBalance.balance) lowestBalance = { date: day, balance }
    if (balance < 0 && firstShortage === undefined) firstShortage = { date: day, amountYen: -balance }
  }

  return { date, availableBalance, balanceAfterPayment, lowestBalance, firstShortage }
}
