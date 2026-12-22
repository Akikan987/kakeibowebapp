import { useEffect, useMemo, useRef, useState } from 'react'
import { IonIcon, IonSegment, IonSegmentButton, IonToggle } from '@ionic/react'
import { add, copyOutline, createOutline, pieChartOutline, repeatOutline, trashOutline } from 'ionicons/icons'
import { Box, Stack, Typography } from '@mui/material'
import { LedgerIconButton } from './LedgerControls'
import { BudgetCopyReview, ExistingEntryReview, RecurringReview, type CopyReview, type RecurringRow } from './PlanningReviews'
import { SelectField } from './SelectField'
import { Button, Card, Field, Modal, yen } from './ui'
import { useYenField } from './useYenField'
import { DEFAULT_CASH_METHOD_ID } from '../db'
import { useStore, type RecurringTemplateDraft } from '../store'
import { listCategoryNames } from '../domain/categories'
import { buildBudgetCopyPlan, findEquivalentRecurringEntry, isRecurringDue, monthKeyOf, recurringDueDate } from '../domain/planning'
import { todayOverview } from '../domain/today'
import { TYPE_EXPENSE, TYPE_INCOME, type Budget, type RecurringTemplate } from '../types'
import './PlanningSections.css'

const amountLabel = (remaining: number) => remaining >= 0 ? '残り' : '超過'

export function PlanningSections() {
  const s = useStore()
  const { year, month } = s.month
  const monthKey = monthKeyOf(year, month)
  const monthLabel = year + '年' + month + '月'
  const previous = new Date(year, month - 2, 1)
  const sourceMonthKey = monthKeyOf(previous.getFullYear(), previous.getMonth() + 1)
  const sourceLabel = previous.getFullYear() + '年' + (previous.getMonth() + 1) + '月'
  const [today, setToday] = useState(() => new Date())
  const [templateDraft, setTemplateDraft] = useState<RecurringTemplateDraft | null>(null)
  const [budgetDraft, setBudgetDraft] = useState<{ category: string; amountYen: string } | null>(null)
  const [pendingTemplateDelete, setPendingTemplateDelete] = useState<RecurringTemplate | null>(null)
  const [pendingBudgetDelete, setPendingBudgetDelete] = useState<Budget | null>(null)
  const [copyReview, setCopyReview] = useState<CopyReview | null>(null)
  const [recurringReview, setRecurringReview] = useState<{ rows: RecurringRow[]; blocked: RecurringRow[] } | null>(null)
  const [singleReview, setSingleReview] = useState<RecurringRow | null>(null)
  const [working, setWorking] = useState(false)
  const workPending = useRef(false)

  useEffect(() => {
    const update = () => setToday(new Date())
    const timer = window.setInterval(update, 60_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  const monthBudgets = s.budgets.filter((budget) => budget.monthKey === monthKey && !budget.deleted)
  const overall = monthBudgets.find((budget) => budget.category === '')
  const categories = monthBudgets.filter((budget) => budget.category !== '')
  const { daysInMonth, remaining, daily } = todayOverview(today, s.month, overall?.amountYen, s.summary.expenseTotal)
  const copyPlan = buildBudgetCopyPlan(s.budgets, sourceMonthKey, monthKey)
  const monthExpenses = useMemo(() => {
    const start = new Date(year, month - 1, 1).getTime()
    const end = new Date(year, month, 1).getTime()
    return s.expenses.filter((expense) => expense.purchasedAtMillis >= start && expense.purchasedAtMillis < end)
  }, [s.expenses, year, month])
  const recurringRows: RecurringRow[] = s.recurringTemplates.filter((template) => !template.deleted).map((template) => {
    const registered = s.recurringRegistered(template.id, year, month)
    return {
      template,
      date: recurringDueDate(year, month, template.dayOfMonth),
      due: isRecurringDue(year, month, template.dayOfMonth, today),
      registered,
      missingPayment: template.type === TYPE_EXPENSE && !s.paymentMethods.some((method) => method.id === template.paymentMethodId),
      equivalent: template.active && !registered ? findEquivalentRecurringEntry(template, monthExpenses, year, month) : undefined,
    }
  })
  const incomeRows = recurringRows.filter(({ template }) => template.active && template.type === TYPE_INCOME)
  const expenseRows = recurringRows.filter(({ template }) => template.active && template.type !== TYPE_INCOME)
  const pausedRows = recurringRows.filter(({ template }) => !template.active)
  const dueRows = recurringRows.filter(({ template, due, registered }) => template.active && due && !registered)
  const hasManual = recurringRows.some(({ template }) => template.active && !template.autoPostFromMillis)
  const blockedRows = dueRows.filter((row) => row.equivalent || row.missingPayment)
  const candidates = dueRows.filter((row) => !row.equivalent && !row.missingPayment)

  const editBudget = (budget?: Budget) => setBudgetDraft({ category: budget?.category ?? '', amountYen: String(budget?.amountYen ?? '') })
  const editTemplate = (template?: RecurringTemplate) => setTemplateDraft({
    editingId: template?.id ?? null,
    title: template?.title ?? '',
    amountYen: String(template?.amountYen ?? ''),
    category: template?.category ?? '',
    type: template?.type ?? TYPE_EXPENSE,
    paymentMethodId: template?.paymentMethodId ?? s.paymentMethods[0]?.id ?? DEFAULT_CASH_METHOD_ID,
    dayOfMonth: template?.dayOfMonth ?? 1,
    active: template?.active ?? true,
    autoPost: template ? !!template.autoPostFromMillis : true,
  })
  async function runPlanningWrite(action: () => Promise<unknown>, errorMessage: string) {
    if (workPending.current) return
    workPending.current = true
    setWorking(true)
    try {
      await action()
    } catch {
      s.notify(errorMessage, 'error')
    } finally {
      workPending.current = false
      setWorking(false)
    }
  }

  const recurringItem = (row: RecurringRow) => {
    const { template, date, due, registered, missingPayment, equivalent } = row
    return <li className="planning-recurring__row" key={template.id}>
      <div className="planning-recurring__entry">
        <strong>{template.title}</strong>
        <small>{date.getDate()}日 · {template.category}{template.active && template.autoPostFromMillis ? ' · 自動' : ''}</small>
      </div>
      <strong className="planning-recurring__amount">{yen(template.amountYen)}</strong>
      <div className="planning-recurring__actions">
        {registered ? <span className="planning-recurring__status">登録済み</span>
          : !template.active ? <span className="planning-recurring__status">停止中</span>
          : missingPayment ? <span className="planning-recurring__status" data-warning>決済方法を設定</span>
          : <Button
            variant={due && !equivalent ? 'outline' : 'text'}
            size="small"
            disabled={working}
            aria-label={template.title + 'を' + month + '月分として登録'}
            onClick={() => {
              if (equivalent) setSingleReview(row)
              else void runPlanningWrite(() => s.registerRecurringTemplate(template, year, month), '明細を登録できませんでした')
            }}
          >{equivalent ? '明細を確認' : '登録'}</Button>}
        <LedgerIconButton label={template.title + 'を編集'} icon={createOutline} onClick={() => editTemplate(template)} />
        <LedgerIconButton label={template.title + 'を削除'} icon={trashOutline} color="danger" onClick={() => setPendingTemplateDelete(template)} />
      </div>
    </li>
  }
  const recurringGroup = (label: string, rows: RecurringRow[]) => {
    if (rows.length === 0) return null
    const total = rows.reduce((amount, row) => amount + row.template.amountYen, 0)
    return <div className="planning-recurring__group">
      <div className="planning-recurring__group-title">
        <h3>{label}</h3>
        <div><strong>{yen(total)}</strong><span>／月</span><small>年換算 {yen(total * 12)}</small></div>
      </div>
      <ul>{rows.map(recurringItem)}</ul>
    </div>
  }

  return <>
    <section className="planning-section" aria-labelledby="planning-budget-title">
      <div className="planning-section__heading">
        <h2 id="planning-budget-title">{month}月の予算</h2>
        <IonIcon icon={pieChartOutline} aria-hidden="true" />
      </div>
      <Card className="planning-budget">
        <div className="planning-budget__heading">
          <h3>月全体</h3>
          <div className="planning-budget__controls">
            <LedgerIconButton label="月全体の予算を設定" icon={createOutline} onClick={() => editBudget(overall)} />
            {overall && <LedgerIconButton label="月全体の予算を削除" icon={trashOutline} color="danger" onClick={() => setPendingBudgetDelete(overall)} />}
          </div>
        </div>
        <dl className="planning-budget__amounts">
          <div>
            <dt>{remaining === undefined ? 'この月の支出' : remaining < 0 ? '予算超過' : '残り予算'}</dt>
            <dd data-warning={remaining !== undefined && remaining < 0 ? true : undefined}>
              {yen(Math.abs(remaining ?? s.summary.expenseTotal))}
            </dd>
          </div>
          {daily !== undefined && <div>
            <dt>今日の予算目安</dt>
            <dd>{yen(daily)}<small>／日</small></dd>
            <small>今日を含めて残り{daysInMonth - today.getDate() + 1}日</small>
          </div>}
        </dl>
        {overall ? <BudgetMeter label="月全体" budget={overall} spent={s.summary.expenseTotal} />
          : <p className="planning-section__muted">予算未設定</p>}
      </Card>
      <div className="planning-section__toolbar">
        <Button variant={overall ? 'outline' : 'primary'} startIcon={<IonIcon icon={add} aria-hidden="true" />} onClick={() => editBudget()}>予算を設定</Button>
        {copyPlan.eligible.length + copyPlan.existing.length > 0 && <Button
          variant="outline"
          startIcon={<IonIcon icon={copyOutline} aria-hidden="true" />}
          onClick={() => setCopyReview({ sourceMonthKey, sourceLabel, rows: copyPlan.eligible, alreadySet: copyPlan.existing })}
        >前月からコピー</Button>}
      </div>
      {categories.length > 0 && <details className="planning-section__details" open>
        <summary>品目別の予算 <small>{categories.length}件</small></summary>
        <ul className="planning-budget__categories">{categories.map((budget) => {
          const spent = s.summary.categoryTotals.find(({ name }) => name === budget.category)?.total ?? 0
          const left = budget.amountYen - spent
          return <li key={budget.id}>
            <div className="planning-budget__category-heading">
              <h3>{budget.category}</h3>
              <strong data-warning={left < 0 ? true : undefined}>{amountLabel(left)} {yen(Math.abs(left))}</strong>
              <div className="planning-budget__controls">
                <LedgerIconButton label={budget.category + 'の予算を設定'} icon={createOutline} onClick={() => editBudget(budget)} />
                <LedgerIconButton label={budget.category + 'の予算を削除'} icon={trashOutline} color="danger" onClick={() => setPendingBudgetDelete(budget)} />
              </div>
            </div>
            <BudgetMeter label={budget.category} budget={budget} spent={spent} />
          </li>
        })}</ul>
      </details>}
    </section>

    <section id="月の定期項目" className="planning-section" aria-labelledby="planning-recurring-title">
      <div className="planning-section__heading">
        <h2 id="planning-recurring-title">{month}月の定期項目</h2>
        <IonIcon icon={repeatOutline} aria-hidden="true" />
      </div>
      {dueRows.length > 0 && <div className="planning-recurring__review">
        <p>
          <strong>登録日を迎えた項目が{dueRows.length}件</strong>
          {blockedRows.length > 0 && <small>うち{blockedRows.length}件は確認が必要です</small>}
        </p>
        <Button variant="primary" onClick={() => setRecurringReview({ rows: candidates, blocked: blockedRows })}>登録内容を確認</Button>
      </div>}
      {recurringRows.length === 0
        ? <p className="planning-section__muted">家賃や給与などを、毎月の明細に登録できます。</p>
        : <>
          {recurringGroup('固定費・サブスク', expenseRows)}
          {recurringGroup('給与などの定期収入', incomeRows)}
          {pausedRows.length > 0 && <details className="planning-section__details">
            <summary>停止中 <small>{pausedRows.length}件</small></summary>
            <ul className="planning-recurring__paused">{pausedRows.map(recurringItem)}</ul>
          </details>}
        </>}
      <div className="planning-section__toolbar">
        <Button variant="outline" startIcon={<IonIcon icon={add} aria-hidden="true" />} onClick={() => editTemplate()}>定期項目を追加</Button>
        {hasManual && <Button variant="text" disabled={working} onClick={() => void runPlanningWrite(s.automateRecurringTemplates, '自動登録に切り替えられませんでした')}>すべて自動登録にする</Button>}
      </div>
    </section>

    {copyReview && <BudgetCopyReview
      review={copyReview} targetLabel={monthLabel} busy={working} onClose={() => setCopyReview(null)}
      onCopy={() => void runPlanningWrite(async () => {
        if (await s.copyBudgets(copyReview.sourceMonthKey, monthKey, copyReview.rows)) setCopyReview(null)
      }, '予算をコピーできませんでした')}
    />}
    {recurringReview && <RecurringReview
      {...recurringReview} monthLabel={monthLabel} paymentName={s.paymentMethodName} busy={working} onClose={() => setRecurringReview(null)}
      onRegister={(templates) => void runPlanningWrite(async () => {
        if (await s.registerRecurringTemplates(templates, year, month)) setRecurringReview(null)
      }, '定期項目を登録できませんでした')}
    />}
    {singleReview && <ExistingEntryReview row={singleReview} busy={working} onClose={() => setSingleReview(null)}
      onRegister={() => void runPlanningWrite(async () => {
        if (await s.registerRecurringTemplate(singleReview.template, year, month, singleReview.equivalent)) setSingleReview(null)
      }, '明細を登録できませんでした')}
    />}
    {templateDraft && <RecurringModal draft={templateDraft} onChange={setTemplateDraft} onClose={() => setTemplateDraft(null)} onSave={async () => { if (await s.saveRecurringTemplate(templateDraft)) setTemplateDraft(null) }} />}
    {budgetDraft && <BudgetModal
      month={month}
      draft={budgetDraft}
      onChange={setBudgetDraft}
      onClose={() => setBudgetDraft(null)}
      onSave={async (amount) => {
        if (await s.saveBudget(monthKey, budgetDraft.category, amount)) setBudgetDraft(null)
      }}
    />}
    {pendingTemplateDelete && <Modal title="定期項目を削除しますか？" onClose={() => setPendingTemplateDelete(null)}>
      <Typography color="text.secondary">「{pendingTemplateDelete.title}」を削除します。登録済みの明細は残ります。</Typography>
      <Stack direction="row" spacing={1.5} sx={{ mt: 3 }}>
        <Button variant="outline" onClick={() => setPendingTemplateDelete(null)}>キャンセル</Button>
        <Button color="#D32F2F" onClick={async () => { await s.deleteRecurringTemplate(pendingTemplateDelete); setPendingTemplateDelete(null) }}>削除</Button>
      </Stack>
    </Modal>}
    {pendingBudgetDelete && <Modal title={(pendingBudgetDelete.category || '月全体') + 'の予算（' + yen(pendingBudgetDelete.amountYen) + '）を削除しますか？'} onClose={() => setPendingBudgetDelete(null)}>
      <Stack direction="row" spacing={1.5}>
        <Button variant="outline" onClick={() => setPendingBudgetDelete(null)}>キャンセル</Button>
        <Button color="#D32F2F" onClick={async () => { await s.deleteBudget(pendingBudgetDelete); setPendingBudgetDelete(null) }}>削除</Button>
      </Stack>
    </Modal>}
  </>
}

function BudgetMeter({ label, budget, spent }: { label: string; budget: Budget; spent: number }) {
  const max = Math.max(1, budget.amountYen)
  return <div className="planning-budget__meter" data-warning={spent > budget.amountYen ? true : undefined}>
    <progress max={max} value={Math.max(0, Math.min(spent, max))} aria-label={label + 'の予算使用額'} />
    <span>使用 {yen(spent)} / 予算 {yen(budget.amountYen)}</span>
  </div>
}

function BudgetModal({ month, draft, onChange, onClose, onSave }: {
  month: number
  draft: { category: string; amountYen: string }
  onChange: (draft: { category: string; amountYen: string }) => void
  onClose: () => void
  onSave: (amount: number) => Promise<void>
}) {
  const s = useStore()
  const amountField = useYenField(draft.amountYen, (amountYen) => onChange({ ...draft, amountYen }))
  return <Modal title={`${month}月の予算を設定`} onClose={onClose}>
    <Stack spacing={2}>
      <SelectField label="対象" value={draft.category} onChange={(category) => onChange({ ...draft, category })}>
        <option value="">月全体</option>
        {[...new Set([...s.categories.map((category) => category.name), draft.category])].filter(Boolean).map((name) => <option key={name} value={name}>{name}</option>)}
      </SelectField>
      <Field label="予算額（円）" {...amountField.field} />
      <Stack direction="row" spacing={1.5}>
        <Button variant="outline" onClick={onClose}>キャンセル</Button>
        <Button onClick={() => {
          const amount = amountField.validate()
          if (amount !== undefined) void onSave(amount)
        }}>保存</Button>
      </Stack>
    </Stack>
  </Modal>
}

function RecurringModal({ draft, onChange, onClose, onSave }: { draft: RecurringTemplateDraft; onChange: (draft: RecurringTemplateDraft) => void; onClose: () => void; onSave: () => Promise<void> }) {
  const s = useStore()
  const [categoryError, setCategoryError] = useState(false)
  const categoryInputRef = useRef<HTMLSelectElement>(null)
  const categoryNames = listCategoryNames(s.categories, draft.type, draft.category)
  const patch = (value: Partial<RecurringTemplateDraft>) => onChange({ ...draft, ...value })
  const amountField = useYenField(draft.amountYen, (amountYen) => patch({ amountYen }))
  const save = () => {
    if (amountField.validate() === undefined) return
    setCategoryError(!draft.category)
    if (!draft.category) {
      categoryInputRef.current?.scrollIntoView({ block: 'center' })
      categoryInputRef.current?.focus()
      return
    }
    void onSave()
  }
  const changeType = (type: string) => {
    if (draft.type !== type) patch({ type, category: '' })
  }
  return <Modal title={draft.editingId ? '定期項目を編集' : '定期項目を追加'} onClose={onClose}>
    <Stack spacing={2}>
      <IonSegment className="planning-segment" value={draft.type} aria-label="定期項目の種類" onIonChange={(event) => {
        const { value } = event.detail
        if (value === TYPE_EXPENSE || value === TYPE_INCOME) changeType(value)
      }}>
        <IonSegmentButton value={TYPE_EXPENSE}>支出</IonSegmentButton>
        <IonSegmentButton value={TYPE_INCOME}>収入</IonSegmentButton>
      </IonSegment>
      <Field label="名前" value={draft.title} onChange={(event) => patch({ title: event.target.value })} placeholder="例: 家賃" />
      <Field label="金額（円）" {...amountField.field} />
      <SelectField label="毎月の登録日" value={draft.dayOfMonth} onChange={(day) => patch({ dayOfMonth: Number(day) })}>
        {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{day}日</option>)}
      </SelectField>
      <Box>
        <SelectField
          selectRef={categoryInputRef}
          label="品目"
          required
          aria-invalid={categoryError && !draft.category}
          aria-describedby={categoryError && !draft.category ? 'recurring-category-error' : undefined}
          value={draft.category}
          onChange={(category) => patch({ category })}
        >
          <option value="" disabled>未選択</option>
          {categoryNames.map((name) => <option key={name} value={name}>{name}</option>)}
        </SelectField>
        {categoryError && !draft.category && <Typography id="recurring-category-error" role="alert" color="error.main" variant="caption">品目を選んでください</Typography>}
      </Box>
      {draft.type === TYPE_EXPENSE && <SelectField label="決済方法" value={draft.paymentMethodId} onChange={(paymentMethodId) => patch({ paymentMethodId })}>
        {!s.paymentMethods.some((method) => method.id === draft.paymentMethodId) && <option value={draft.paymentMethodId} disabled>未設定</option>}
        {s.paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
      </SelectField>}
      <IonToggle checked={draft.active} labelPlacement="start" onIonChange={(event) => patch({ active: event.detail.checked })}>この項目を使う</IonToggle>
      {draft.active && <IonToggle checked={draft.autoPost} labelPlacement="start" onIonChange={(event) => patch({ autoPost: event.detail.checked })}>登録日に自動で登録する</IonToggle>}
      <Typography variant="caption" color="text.secondary">{!draft.active
        ? '停止中は明細に登録しません。'
        : draft.autoPost
          ? '今日以降の登録日に、アプリを開いたとき明細へ追加します。同じ内容を記録済みの月や、プリペイドの残高が足りない月は追加しません。'
          : '予算画面で登録を確定すると、その月の明細に追加されます。'}</Typography>
      <Stack direction="row" spacing={1.5}>
        <Button variant="outline" onClick={onClose}>キャンセル</Button>
        <Button onClick={save}>保存</Button>
      </Stack>
    </Stack>
  </Modal>
}
