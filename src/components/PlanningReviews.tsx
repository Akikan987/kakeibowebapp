import { useState } from 'react'
import { Stack, Typography } from '@mui/material'
import { Button, Modal, yen } from './ui'
import type { Budget, Expense, RecurringTemplate } from '../types'
import { TYPE_INCOME } from '../types'

export interface RecurringRow {
  template: RecurringTemplate
  date: Date
  due: boolean
  registered: boolean
  missingPayment: boolean
  equivalent?: Expense
}

export interface CopyReview {
  sourceMonthKey: string
  sourceLabel: string
  rows: Budget[]
  alreadySet: Budget[]
}

const shortDate = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric' })

export function BudgetCopyReview({ review, targetLabel, busy, onClose, onCopy }: {
  review: CopyReview
  targetLabel: string
  busy: boolean
  onClose: () => void
  onCopy: () => void
}) {
  return <Modal title="前月の予算をコピー" dismissible={!busy} onClose={onClose}>
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">{review.sourceLabel}から{targetLabel}へ</Typography>
      {review.rows.length > 0 && <ul className="planning-review__list">{review.rows.map((budget) =>
        <li key={budget.id}><span>{budget.category || '月全体'}</span><strong>{yen(budget.amountYen)}</strong></li>,
      )}</ul>}
      {review.alreadySet.length > 0 && <Typography variant="body2" color="text.secondary">
        設定済み · {review.alreadySet.map((budget) => budget.category || '月全体').join('、')}
      </Typography>}
      {review.rows.length === 0 && <Typography variant="body2">コピーできる予算はありません。</Typography>}
      <Stack direction="row" spacing={1.5}>
        <Button variant="outline" disabled={busy} onClick={onClose}>キャンセル</Button>
        <Button disabled={busy || !review.rows.length} onClick={onCopy}>{busy ? 'コピー中…' : `${review.rows.length}件をコピー`}</Button>
      </Stack>
    </Stack>
  </Modal>
}

export function RecurringReview({ rows, blocked, monthLabel, paymentName, busy, onClose, onRegister }: {
  rows: RecurringRow[]
  blocked: RecurringRow[]
  monthLabel: string
  paymentName: (id: string) => string
  busy: boolean
  onClose: () => void
  onRegister: (templates: RecurringTemplate[]) => void
}) {
  const [selected, setSelected] = useState(() => new Set(rows.map(({ template }) => template.id)))
  const templates = rows.filter(({ template }) => selected.has(template.id)).map(({ template }) => template)
  const income = templates.filter((template) => template.type === TYPE_INCOME).reduce((total, template) => total + template.amountYen, 0)
  const expense = templates.filter((template) => template.type !== TYPE_INCOME).reduce((total, template) => total + template.amountYen, 0)
  return <Modal title="定期項目の登録内容" dismissible={!busy} onClose={onClose}>
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">{monthLabel}の明細に追加する項目を選んでください。</Typography>
      {rows.length > 0 && <ul className="planning-review__list">{rows.map(({ template, date }) =>
        <li key={template.id}>
          <label className="planning-review__choice">
            <input type="checkbox" checked={selected.has(template.id)} disabled={busy} onChange={(event) => {
              const checked = event.target.checked
              setSelected((previous) => {
                const next = new Set(previous)
                if (checked) next.add(template.id)
                else next.delete(template.id)
                return next
              })
            }} />
            <span>{template.title}<small>{shortDate.format(date)} · {template.category}{template.type === TYPE_INCOME ? ' · 収入' : ` · ${paymentName(template.paymentMethodId)}`}</small></span>
            <strong>{yen(template.amountYen)}</strong>
          </label>
        </li>,
      )}</ul>}
      {blocked.length > 0 && <div className="planning-review__blocked">
        <Typography variant="subtitle2">確認が必要な項目</Typography>
        <ul className="planning-review__list">{blocked.map(({ template, equivalent, missingPayment }) =>
          <li key={template.id}>
            <span>{template.title}<small>{missingPayment ? '決済方法を設定してください' : equivalent && `${shortDate.format(equivalent.purchasedAtMillis)}に同名・同額の明細があります`}</small></span>
            <strong>{yen(template.amountYen)}</strong>
          </li>,
        )}</ul>
      </div>}
      {templates.length > 0 && <Typography variant="body2" color="text.secondary">
        {expense > 0 && `支出 ${yen(expense)}`}{expense > 0 && income > 0 && ' / '}{income > 0 && `収入 ${yen(income)}`}
      </Typography>}
      <Stack direction="row" spacing={1.5}>
        <Button variant="outline" disabled={busy} onClick={onClose}>{rows.length ? 'キャンセル' : '戻る'}</Button>
        {rows.length > 0 && <Button disabled={busy || templates.length === 0} onClick={() => onRegister(templates)}>{busy ? '登録中…' : `${templates.length}件を登録`}</Button>}
      </Stack>
    </Stack>
  </Modal>
}

export function ExistingEntryReview({ row, busy, onClose, onRegister }: {
  row: RecurringRow
  busy: boolean
  onClose: () => void
  onRegister: () => void
}) {
  return <Modal title="同じ名前と金額の明細があります" dismissible={!busy} onClose={onClose}>
    <Stack spacing={2}>
      <Typography variant="body2">
        {row.equivalent && shortDate.format(row.equivalent.purchasedAtMillis)}に「{row.template.title}」（{yen(row.template.amountYen)}）が記録されています。{shortDate.format(row.date)}の明細を追加しますか？
      </Typography>
      <Stack direction="row" spacing={1.5}>
        <Button variant="outline" disabled={busy} onClick={onClose}>キャンセル</Button>
        <Button disabled={busy} onClick={onRegister}>{busy ? '登録中…' : '追加する'}</Button>
      </Stack>
    </Stack>
  </Modal>
}
