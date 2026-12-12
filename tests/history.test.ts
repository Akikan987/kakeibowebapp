import assert from 'node:assert/strict'
import test from 'node:test'
import { filterHistoryEntries, groupHistoryDays, type HistoryFilters } from '../src/entries/history.ts'
import type { Expense } from '../src/types.ts'

const entry = (id: string, day: number, hour: number, amountYen: number, type = 'expense'): Expense => ({
  id, type, amountYen, title: id, purchasedAtMillis: new Date(2026, 10, day, hour).getTime(),
  category: 'その他', source: 'manual', paymentMethodId: '', updatedAt: 1, deleted: false,
})

test('日付と時刻の新しい順に表示し、ページで分かれた日も合計を省略しない', () => {
  const older = entry('older', 9, 23, 400)
  const morning = entry('morning', 10, 0, 500)
  const evening = entry('evening', 10, 18, 800)
  const income = entry('income', 10, 12, 2500, 'income')
  const rows = [older, morning, evening, income]
  const netAmount = (expense: Expense) => expense.amountYen - (expense.id === 'evening' ? 300 : 0)
  const firstPage = groupHistoryDays(rows, netAmount, 2)
  assert.deepEqual(firstPage.map((day) => day.expenses.map((expense) => expense.id)), [['evening', 'income']])
  assert.equal(firstPage[0].dateMillis, new Date(2026, 10, 10).getTime())
  assert.equal(firstPage[0].expenseTotal, 1000)
  assert.equal(firstPage[0].incomeTotal, 2500)
  const all = groupHistoryDays(rows, netAmount, 10)
  assert.deepEqual(all.map((day) => day.expenses.map((expense) => expense.id)), [['evening', 'income', 'morning'], ['older']])
  assert.equal(all[1].expenseTotal, 400)
})

const unfiltered: HistoryFilters = {
  query: '', type: '', category: '', paymentMethodId: '', from: '', to: '',
  minAmount: '', maxAmount: '', splitOnly: false,
}

test('表示月が空でも期間指定は月をまたぎ、終了日の明細まで含む', () => {
  const december = new Date(2026, 11, 1).getTime()
  const rows = [
    { ...entry('before', 29, 23, 500), purchasedAtMillis: new Date(2026, 9, 31, 23, 59, 59, 999).getTime() },
    entry('first', 1, 0, 500),
    { ...entry('last', 30, 23, 500), purchasedAtMillis: december - 1 },
    { ...entry('after', 1, 0, 500), purchasedAtMillis: december },
  ]
  const month = { year: 2027, month: 1 }
  const match = (filters: Partial<HistoryFilters>) =>
    filterHistoryEntries(rows, month, { ...unfiltered, ...filters }, () => '', () => 0)
      .map((expense) => expense.id)

  assert.deepEqual(match({}), [])
  assert.deepEqual(match({ from: '2026-11-01', to: '2026-12-01' }), ['first', 'last', 'after'])
  assert.deepEqual(match({ from: '2026-11-01', to: '2026-11-30' }), ['first', 'last'])
  assert.deepEqual(match({ from: '2026-12-01' }), ['after'])
  assert.deepEqual(match({ to: '2026-11-01' }), ['before', 'first'])
  assert.deepEqual(match({ from: '2026-12-01', to: '2026-11-30' }), [])
})

test('全角の検索語を明細と決済方法に照合し、ほかの絞り込みも適用する', () => {
  const matching = { ...entry('matching', 10, 18, 800), title: '駅前カフェ', paymentMethodId: 'card' }
  const noSplit = { ...matching, id: 'no-split' }
  const cash = { ...matching, id: 'cash', paymentMethodId: 'cash' }
  const match = filterHistoryEntries(
    [matching, noSplit, cash],
    { year: 2026, month: 11 },
    { ...unfiltered, query: '  ＶＩＳＡ　カフェ  ', minAmount: '800', maxAmount: '800', splitOnly: true },
    (id) => id === 'card' ? 'Visa' : '現金',
    (id) => id === 'no-split' ? 0 : 300,
  )
  assert.deepEqual(match.map((expense) => expense.id), ['matching'])
})
