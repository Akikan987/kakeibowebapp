import { useEffect, useMemo, useRef, useState } from 'react'
import { IonAccordion, IonAccordionGroup, IonCheckbox, IonIcon, IonItem, IonLabel, IonList } from '@ionic/react'
import { closeOutline, copyOutline, ellipsisVertical, filterOutline, returnUpBackOutline, searchOutline, trashOutline } from 'ionicons/icons'
import { RefundHistory, RefundModal } from '../components/Refunds'
import { Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { LedgerIconButton } from '../components/LedgerControls'
import { SelectField } from '../components/SelectField'
import { Button, Field, Modal, MonthSwitcher, Screen, yen } from '../components/ui'
import { useStore, type ExpenseDraft } from '../store'
import { TYPE_EXPENSE, TYPE_INCOME, type Expense } from '../types'
import { entryFromExpense } from '../entries/fromExpense'
import { filterHistoryEntries, groupHistoryDays, type HistoryFilters } from '../entries/history'
import './ListScreen.css'

const initialFilters: HistoryFilters = {
  query: '',
  type: '',
  category: '',
  paymentMethodId: '',
  from: '',
  to: '',
  minAmount: '',
  maxAmount: '',
  splitOnly: false,
}

const PAGE_SIZE = 50
const historyDate = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })
const historyFullDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
const filterDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric' })
const historyTime = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export function ListScreen({ onAddExpense, onEdit, onDuplicate }: {
  onAddExpense: () => void
  onEdit: (draft: ExpenseDraft) => void
  onDuplicate: (draft: ExpenseDraft) => void
}) {
  const s = useStore()
  const [pendingDelete, setPendingDelete] = useState<Expense | null>(null)
  const pendingDeleteSplits = pendingDelete ? s.splitsOfExpense(pendingDelete.id) : []
  const [refundTarget, setRefundTarget] = useState<Expense | null>(null)
  const [filters, setFilters] = useState<HistoryFilters>(initialFilters)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [entryMenuId, setEntryMenuId] = useState<string | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const menuExpense = entryMenuId ? s.expenses.find((expense) => expense.id === entryMenuId) : undefined

  const categories = useMemo(
    () => [...new Set(s.expenses.map(({ category }) => category).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'ja')),
    [s.expenses],
  )
  const filteredExpenses = useMemo(
    () => filterHistoryEntries(s.expenses, s.month, filters, s.paymentMethodName, s.splitSumOf),
    [s.expenses, s.month, filters, s.paymentMethodName, s.splitSumOf],
  )
  const shownCount = Math.min(filteredExpenses.length, visibleCount)
  const remainingCount = filteredExpenses.length - shownCount
  const historyDays = useMemo(() => groupHistoryDays(filteredExpenses, s.netAmount, visibleCount), [filteredExpenses, s.netAmount, visibleCount])
  const hasDateRange = !!(filters.from || filters.to)
  const defaultPeriod = hasDateRange ? null : `${s.month.year}-${s.month.month}`
  const dayFormat = hasDateRange ? historyFullDate : historyDate
  const invalidDateRange = !!(filters.from && filters.to && filters.from > filters.to)
  const startDate = filters.from && filterDate.format(new Date(`${filters.from}T00:00:00`))
  const endDate = filters.to && filterDate.format(new Date(`${filters.to}T00:00:00`))
  const selectedPeriod = startDate && endDate ? `${startDate} 〜 ${endDate}` : startDate ? `${startDate} 以降` : `${endDate} まで`

  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
    setEntryMenuId(null)
  }, [defaultPeriod])
  useEffect(() => { if (!menuExpense) setEntryMenuId(null) }, [menuExpense])

  const updateFilters = (changes: Partial<HistoryFilters>) => {
    setFilters((current) => ({ ...current, ...changes }))
    setVisibleCount(PAGE_SIZE)
    setEntryMenuId(null)
  }
  const activeFilterCount = Object.entries(filters)
    .filter(([, value]) => typeof value === 'string' ? value.trim() : value).length

  const draftOf = (expense: Expense, duplicate = false) =>
    entryFromExpense(expense, s.splitsOfExpense(expense.id), duplicate)

  return (
    <Screen>
      <Typography component="h1" sx={visuallyHidden}>履歴</Typography>
      {hasDateRange ? (
        <div className="history-period">
          <div aria-live="polite">
            <span className="history-period-label">表示期間</span>
            <strong>{selectedPeriod}</strong>
            {invalidDateRange && <span className="history-period-error">終了日は開始日以降にしてください</span>}
          </div>
          <Button variant="text" sx={{ width: 'auto' }} onClick={() => updateFilters({ from: '', to: '' })}>期間を解除</Button>
        </div>
      ) : (
        <MonthSwitcher year={s.month.year} month={s.month.month} onPrevious={s.prevMonth} onNext={s.nextMonth}
          sx={{ border: 0, '--background': 'transparent', my: 0.5 }} />
      )}
      <section className="history-controls" aria-label="明細の検索と絞り込み">
        <form className="history-search" role="search" onSubmit={(event) => {
          event.preventDefault()
          searchInput.current?.blur()
        }}>
          <IonIcon icon={searchOutline} aria-hidden="true" />
          <input
            ref={searchInput}
            type="search"
            value={filters.query}
            onChange={(event) => updateFilters({ query: event.target.value })}
            aria-label="明細を検索"
            placeholder="店名・品目・決済方法を検索"
            enterKeyHint="search"
            autoComplete="off"
          />
          {filters.query && <LedgerIconButton
            label="検索語をクリア"
            icon={closeOutline}
            onClick={() => { updateFilters({ query: '' }); searchInput.current?.focus() }}
          />}
        </form>
        <IonAccordionGroup className="history-filters">
          <IonAccordion value="filters">
            <IonItem slot="header" lines="none" className="history-filter-header">
              <IonIcon slot="start" icon={filterOutline} aria-hidden="true" />
              <IonLabel>
                <strong>絞り込み{activeFilterCount > 0 && `（${activeFilterCount}件指定）`}</strong>
                <span>
                  {remainingCount > 0
                    ? `${filteredExpenses.length}件中 ${shownCount}件表示`
                    : `${filteredExpenses.length}件表示`}
                </span>
              </IonLabel>
            </IonItem>
            <Stack slot="content" spacing={1.5} sx={{ p: 1.5 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <SelectField label="種類" value={filters.type} onChange={(type) => updateFilters({ type })}>
                  <option value="">すべて</option>
                  <option value={TYPE_EXPENSE}>支出</option>
                  <option value={TYPE_INCOME}>収入</option>
                </SelectField>
                <SelectField label="品目" value={filters.category} onChange={(category) => updateFilters({ category })}>
                  <option value="">すべて</option>
                  {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </SelectField>
              </Stack>
              <SelectField label="決済方法" value={filters.paymentMethodId} onChange={(paymentMethodId) => updateFilters({ paymentMethodId })}>
                <option value="">すべて</option>
                {s.paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
              </SelectField>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <Field label="開始日" type="date" value={filters.from} onChange={(event) => updateFilters({ from: event.target.value })} />
                <Field
                  label="終了日"
                  type="date"
                  value={filters.to}
                  error={invalidDateRange}
                  helperText={invalidDateRange ? '開始日以降の日付を指定してください' : undefined}
                  onChange={(event) => updateFilters({ to: event.target.value })}
                />
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <Field onCalculate={(value) => updateFilters({ minAmount: value })} label="最低金額" type="number" value={filters.minAmount} onChange={(event) => updateFilters({ minAmount: event.target.value })} />
                <Field onCalculate={(value) => updateFilters({ maxAmount: value })} label="最高金額" type="number" value={filters.maxAmount} onChange={(event) => updateFilters({ maxAmount: event.target.value })} />
              </Stack>
              <IonCheckbox className="history-split-only" labelPlacement="end" checked={filters.splitOnly} onIonChange={(event) => updateFilters({ splitOnly: event.detail.checked })}>
                割り勘がある明細だけ
              </IonCheckbox>
              {activeFilterCount > 0 && <Button variant="outline" onClick={() => updateFilters(initialFilters)}>絞り込みを解除</Button>}
            </Stack>
          </IonAccordion>
        </IonAccordionGroup>
      </section>

      {filteredExpenses.length === 0 && activeFilterCount === 0 ? (
        <Stack spacing={1} alignItems="flex-start" className="history-empty">
          <Typography component="h2" variant="subtitle1" fontWeight={700}>
            {s.expenses.length > 0 ? 'この月はまだ明細がありません' : 'まだ明細がありません'}
          </Typography>
          <Button onClick={onAddExpense} sx={{ width: 'auto' }}>支出を記録</Button>
        </Stack>
      ) : (
        <>
          {filteredExpenses.length === 0 ? (
            !invalidDateRange && <Stack spacing={1} alignItems="flex-start" className="history-empty">
              <Typography color="text.secondary">条件に一致する明細はありません</Typography>
              <Button variant="text" onClick={() => updateFilters(initialFilters)} sx={{ width: 'auto' }}>条件をクリア</Button>
            </Stack>
          ) : (
            <Stack spacing={0.75} sx={{ mt: 1 }}>
              {historyDays.map((day) => (
                <section key={day.dateMillis} className="history-day">
                  <div className="history-day-heading">
                    <h2>{dayFormat.format(day.dateMillis)}</h2>
                    {day.expenses.length > 1 && <span>
                      {day.hasExpense ? `本人負担（返金前） ${yen(day.expenseTotal)}` : `収入 ${yen(day.incomeTotal)}`}
                    </span>}
                  </div>
                  <IonList className="history-list" role="list" aria-label={dayFormat.format(day.dateMillis)}>
                    {day.expenses.map((expense) => {
                      const isIncome = expense.type === TYPE_INCOME
                      const split = s.splitSumOf(expense.id)
                      const details = [
                        expense.category,
                        !isIncome && s.paymentMethodName(expense.paymentMethodId),
                        split > 0 && `本人 ${yen(s.netAmount(expense))}（割り勘 ${yen(split)}）`,
                        historyTime.format(expense.purchasedAtMillis),
                      ].filter(Boolean).join(' ・ ')
                      const amount = `${isIncome ? '+' : '-'}${yen(expense.amountYen)}`
                      return (
                        <div key={expense.id} role="listitem" className="history-row">
                          <IonItem
                            button
                            type="button"
                            lines="none"
                            className="history-edit"
                            onClick={() => onEdit(draftOf(expense))}
                            aria-label={`${expense.title}を編集、${amount}、${details}`}
                          >
                            <IonLabel>
                              <span className="history-row-head">
                                <span title={expense.title}>{expense.title}</span>
                                <strong data-income={isIncome}>{amount}</strong>
                              </span>
                              <span className="history-row-details" title={details}>{details}</span>
                            </IonLabel>
                          </IonItem>
                          <LedgerIconButton label={`${expense.title}の操作`} icon={ellipsisVertical} onClick={() => setEntryMenuId(expense.id)} />
                        </div>
                      )
                    })}
                  </IonList>
                </section>
              ))}
            </Stack>
          )}
          {remainingCount > 0 && (
            <Button
              variant="outline"
              sx={{ mt: 1.5 }}
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            >
              さらに表示（残り{remainingCount}件）
            </Button>
          )}
        </>
      )}

      {menuExpense && <Modal presentation="sheet" title={`${menuExpense.title}の操作`} onClose={() => setEntryMenuId(null)}>
        <IonList className="history-list">
          {menuExpense.type !== TYPE_INCOME && (
            <IonItem button type="button" lines="full" onClick={() => { setEntryMenuId(null); setRefundTarget(menuExpense) }}>
              <IonIcon slot="start" icon={returnUpBackOutline} aria-hidden="true" />
              <IonLabel>返金を記録</IonLabel>
            </IonItem>
          )}
          <IonItem button type="button" lines="full" onClick={() => { setEntryMenuId(null); onDuplicate(draftOf(menuExpense, true)) }}>
            <IonIcon slot="start" icon={copyOutline} aria-hidden="true" />
            <IonLabel>複製</IonLabel>
          </IonItem>
          <IonItem button type="button" lines="none" className="history-delete" aria-label={`${menuExpense.title}を削除`} onClick={() => {
            setEntryMenuId(null)
            if (s.splitsOfExpense(menuExpense.id).length > 0) setPendingDelete(menuExpense)
            else void s.deleteExpense(menuExpense)
          }}>
            <IonIcon slot="start" icon={trashOutline} aria-hidden="true" />
            <IonLabel>削除</IonLabel>
          </IonItem>
        </IonList>
      </Modal>}
      <RefundHistory />
      {refundTarget && <RefundModal expense={refundTarget} onClose={() => setRefundTarget(null)} />}
      {pendingDelete && (
        <Modal title="削除しますか？" onClose={() => setPendingDelete(null)}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>「{pendingDelete.title}」（{yen(pendingDelete.amountYen)}）を削除します。</Typography>
          {pendingDeleteSplits.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3, overflowWrap: 'anywhere' }}>
              この支出に含まれる負担（{pendingDeleteSplits.map((split) => `${s.memberName(split.memberId)}さん ${yen(split.amountYen)}`).join('、')}）も割当から外れます。
              清算の記録は残ります。取り消す場合は、割り勘の「清算履歴」から操作してください。
            </Typography>
          )}
          <Stack direction="row" spacing={1.5}>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>キャンセル</Button>
            <Button color="#D32F2F" onClick={() => { setPendingDelete(null); void s.deleteExpense(pendingDelete) }}>削除</Button>
          </Stack>
        </Modal>
      )}
    </Screen>
  )
}
