import { useId, useMemo, useState } from 'react'
import { Box, Stack, Typography } from '@mui/material'
import { SelectField } from '../components/SelectField'
import { Button, Field, Modal, Notice, toLocalInput, yen } from '../components/ui'
import { useYenField } from '../components/useYenField'
import { MAX_ENTRY_YEN } from '../entries/amount'
import { simulatePurchase, type PurchaseForecast } from '../domain/purchaseSimulation'

const dateLabel = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric' })
const dateInputValue = (date: number) => toLocalInput(date).slice(0, 10)
const balanceLabel = (balance: number) => `${balance < 0 ? '−' : ''}${yen(Math.abs(balance))}`

export function PurchaseSimulationDialog({ forecast, hideAmounts, onClose }: {
  forecast: PurchaseForecast
  hideAmounts: boolean
  onClose: () => void
}) {
  const [accountId, setAccountId] = useState(() => forecast.accounts.length === 1 ? forecast.accounts[0].account.id : '')
  const [dateInput, setDateInput] = useState(() => dateInputValue(forecast.start))
  const [amountText, setAmountText] = useState('')
  const [previewAmount, setPreviewAmount] = useState<number>()
  const [revealed, setRevealed] = useState(false)
  const accountHintId = useId()
  const hidden = hideAmounts && !revealed
  const amountField = useYenField(amountText, (value) => { setAmountText(value); setPreviewAmount(undefined) }, { max: MAX_ENTRY_YEN })
  const result = useMemo(() => previewAmount === undefined ? null : simulatePurchase(forecast, accountId, dateInput, previewAmount), [forecast, accountId, dateInput, previewAmount])
  const error = result && 'error' in result ? result.error : undefined
  const preview = result && 'date' in result ? result : null
  const dateError = error === 'beforeOpening' ? '口座・財布の開始日以降を選んでください。'
    : error === 'date' ? '表示中の予定の期間内から支払日を選んでください。' : undefined
  const displayBalance = (balance: number) => hidden ? '••••' : balanceLabel(balance)

  return <Modal title="買い物シミュレーション" onClose={onClose}>
    <Box component="form" noValidate onSubmit={(event) => {
      event.preventDefault()
      const amount = amountField.validate()
      if (amount !== undefined) setPreviewAmount(amount)
    }}>
      <Stack spacing={1.5}>
        <Typography variant="body2" color="text.secondary">現金やデビットなど、支払日に残高が減る買い物が対象です。当日の入出金をまとめて計算します。</Typography>
        <Field label="支払額（円）" {...amountField.field} />
        <Field label="支払日" type="date" value={dateInput} min={dateInputValue(forecast.start)} max={dateInputValue(forecast.end)}
          error={!!dateError} helperText={dateError} onChange={(event) => { setDateInput(event.target.value); setPreviewAmount(undefined) }} />
        <SelectField label="支払元の口座・財布" value={accountId} aria-invalid={error === 'account'}
          aria-describedby={error === 'account' ? accountHintId : undefined}
          onChange={(id) => { setAccountId(id); setPreviewAmount(undefined) }}>
          <option value="" disabled>選択してください</option>
          {accountId && !forecast.accounts.some(({ account }) => account.id === accountId) && <option value={accountId} disabled>利用できない口座・財布</option>}
          {forecast.accounts.map(({ account }) => <option key={account.id} value={account.id}>{account.name}</option>)}
        </SelectField>
        {error === 'account' && <Typography id={accountHintId} role="alert" variant="caption" color="error.main">支払元の口座・財布を選んでください。</Typography>}
        <Button type="submit">試算する</Button>
      </Stack>
    </Box>

    <div aria-live="polite">
      {preview && <Stack spacing={1} sx={{ mt: 2, pt: 1.5, borderTop: '1px solid', borderColor: 'divider', overflowWrap: 'anywhere' }}>
        <Typography variant="body2" color="text.secondary">{dateLabel.format(preview.date)}〜{dateLabel.format(forecast.end)}の見込み</Typography>
        <Stack component="dl" spacing={0.75} sx={{ m: 0 }}>
          <BalanceRow label="支払日の残高（支払前）" value={displayBalance(preview.availableBalance)} />
          <BalanceRow label="支払日の残高（支払後）" value={displayBalance(preview.balanceAfterPayment)} />
          <BalanceRow label={hidden ? '期間内の最低残高' : `最低残高（${dateLabel.format(preview.lowestBalance.date)}）`} value={displayBalance(preview.lowestBalance.balance)} />
        </Stack>
        {!hidden && (preview.firstShortage
          ? <Notice tone="warning">{dateLabel.format(preview.firstShortage.date)}に{yen(preview.firstShortage.amountYen)}不足する見込みです。</Notice>
          : <Typography variant="body2" color="text.secondary">期間内の不足見込みはありません。</Typography>)}
        {hideAmounts && <Button variant="outline" onClick={() => setRevealed(!revealed)}>{hidden ? '試算結果の金額を表示' : '試算結果の金額を隠す'}</Button>}
      </Stack>}
    </div>
  </Modal>
}

function BalanceRow({ label, value }: { label: string; value: string }) {
  return <Stack direction="row" alignItems="baseline" justifyContent="space-between" useFlexGap flexWrap="wrap" columnGap={1}>
    <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
    <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0, ml: 'auto', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
  </Stack>
}
