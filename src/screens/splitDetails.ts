import type { Expense, ExpenseSplit, MemberBalance, Settlement } from '../types.ts'

interface SplitHistoryEntry {
  id: string
  type: 'split' | 'receipt'
  title: string
  amountYen: number
  dateMillis: number | null
  cashAccountId?: string
}

function historyDate(dateMillis?: number) {
  return dateMillis && Number.isFinite(new Date(dateMillis).getTime()) ? dateMillis : null
}

export function splitHistory(
  memberId: string,
  expenses: readonly Expense[],
  splits: readonly ExpenseSplit[],
  settlements: readonly Settlement[],
) {
  const expensesById = new Map(expenses.filter((expense) => !expense.deleted).map((expense) => [expense.id, expense]))
  const rows: SplitHistoryEntry[] = []
  for (const split of splits) {
    if (split.memberId !== memberId || split.deleted) continue
    const expense = expensesById.get(split.expenseId)
    rows.push({
      id: split.id,
      type: 'split',
      title: expense?.title.trim() || '支出の詳細なし',
      amountYen: split.amountYen,
      dateMillis: historyDate(expense?.purchasedAtMillis),
    })
  }
  for (const settlement of settlements) {
    if (settlement.memberId !== memberId || settlement.deleted) continue
    rows.push({
      id: settlement.id,
      type: 'receipt',
      title: '清算の受取',
      amountYen: settlement.amountYen,
      dateMillis: historyDate(settlement.dateMillis),
      cashAccountId: settlement.cashAccountId,
    })
  }
  return rows.sort((a, b) => (b.dateMillis ?? -Infinity) - (a.dateMillis ?? -Infinity))
}

const historyDateFormat = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit' })

export function formatSplitDate(dateMillis: number | null) {
  return dateMillis === null ? '日付不明' : historyDateFormat.format(dateMillis)
}

const formatAmount = (amount: number) => `${amount.toLocaleString('ja-JP')}円`

export function splitShareText(
  balance: Pick<MemberBalance, 'charged' | 'settled' | 'remaining'>,
  rows: readonly SplitHistoryEntry[],
  includeHistory: boolean,
) {
  const summary = [
    '割り勘の明細',
    `負担額 ${formatAmount(balance.charged)}`,
    `受取済み ${formatAmount(balance.settled)}`,
    balance.remaining < 0
      ? `受取超過 ${formatAmount(-balance.remaining)}`
      : `残り ${formatAmount(balance.remaining)}`,
  ]
  if (includeHistory && rows.length > 0) {
    summary.push('', '履歴')
    for (const row of rows) {
      const label = row.type === 'split' ? `${row.title.replace(/\s+/gu, ' ')} 負担分` : '清算の受取'
      summary.push(`${formatSplitDate(row.dateMillis)} ${label} ${formatAmount(row.amountYen)}`)
    }
  }
  return summary.join('\n')
}
