import { useEffect, useId, useMemo, useState } from 'react'
import { Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { IonIcon } from '@ionic/react'
import { alertCircleOutline, basketOutline, calendarOutline, chevronBack, chevronForward, peopleOutline, pieChartOutline, walletOutline } from 'ionicons/icons'
import { Button, Screen, yen } from '../components/ui'
import { buildAccountForecast } from '../domain/accountForecast'
import { useStore } from '../store'
import { PurchaseSimulationDialog } from './PurchaseSimulationDialog'
import './ScheduleScreen.css'

interface ScheduleScreenProps {
  onSplit: () => void
  onWallet: () => void
  onPlanning: (year: number, month: number) => void
  compact?: boolean
}

type Forecast = ReturnType<typeof buildAccountForecast>
const statusLabel = { recorded: '記録済み', confirmed: '請求確定', estimated: '引落見込み' }
const dateLabel = (date: number) => new Date(date).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })
const amountLabel = (amount: number) => amount < 0 ? `−${yen(-amount)}` : yen(amount)

// Calendar days stay equally spaced across daylight-saving boundaries.
function dayNumber(timestamp: number) {
  const date = new Date(timestamp)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

function BalanceChart({ forecast }: { forecast: Forecast }) {
  const gradientId = useId()
  const titleId = useId()
  const { start, end, points, shortage } = forecast
  const first = points[0]
  const last = points[points.length - 1]
  const left = 27
  const right = 341
  const top = 15
  const bottom = 122
  const days = dayNumber(end) - dayNumber(start)
  const minimum = Math.min(0, ...points.map((point) => point.balance))
  const maximum = Math.max(0, ...points.map((point) => point.balance))
  const range = maximum - minimum || 1
  const x = (date: number) => days === 0 ? left : left + (dayNumber(date) - dayNumber(start)) / days * (right - left)
  const y = (balance: number) => top + (maximum - balance + range * .10) / (range * 1.2) * (bottom - top)
  const zero = y(0)
  const line = `M ${x(first.date)} ${y(first.balance)} ${points.slice(1).map((point) => `H ${x(point.date)} V ${y(point.balance)}`).join(' ')} H ${right}`
  const area = `${line} V ${zero} H ${left} Z`
  const ticks = days >= 6 ? [0, Math.round(days / 3), Math.round(days * 2 / 3), days] : [...new Set([0, days])]
  const shortagePoint = shortage && [...points].reverse().find((point) => point.date === shortage.date)
  return <svg className="money-schedule__chart" viewBox="0 0 353 148" role="img" aria-labelledby={titleId}>
    <title id={titleId}>{`口座残高の合計。${dateLabel(start)}の${amountLabel(first.balance)}から${dateLabel(end)}の${amountLabel(last.balance)}へ。${shortage ? `${shortage.account.name}は${dateLabel(shortage.date)}に${yen(shortage.amountYen)}不足する見込み。` : ''}`}</title>
    <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor="currentColor" stopOpacity=".35" />
      <stop offset="100%" stopColor="currentColor" stopOpacity=".04" />
    </linearGradient></defs>
    <line x1={left} y1={bottom} x2={right} y2={bottom} className="money-schedule__axis" />
    <path d={area} fill={`url(#${gradientId})`} />
    <line x1={left} y1={zero} x2={right} y2={zero} className="money-schedule__zero" />
    <text x={left - 7} y={zero} textAnchor="end" dominantBaseline="middle">0</text>
    <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    {shortage && shortagePoint && <circle cx={x(shortage.date)} cy={y(shortagePoint.balance)} r="4.5" className="money-schedule__marker" />}
    {ticks.map((offset) => {
      const date = new Date(start)
      date.setDate(date.getDate() + offset)
      const tickX = x(date.getTime())
      return <g key={offset}>
        <line x1={tickX} y1={bottom} x2={tickX} y2={bottom + 4} className="money-schedule__axis" />
        <text x={tickX} y={140} textAnchor={offset === 0 ? 'start' : offset === days ? 'end' : 'middle'}>{date.getDate()}日</text>
      </g>
    })}
  </svg>
}

function ForecastEntries({ entries, names }: { entries: Forecast['events']; names: Map<string, string> }) {
  return <ul className="money-schedule__entries">{entries.map((entry) => <li key={entry.id}>
    <time dateTime={new Date(entry.date).toLocaleDateString('sv-SE')}>{dateLabel(entry.date)}</time>
    <div>
      <div className="money-schedule__entry-title">{entry.title}</div>
      <div className="money-schedule__subtle">{statusLabel[entry.status]} · {names.get(entry.accountId ?? '') ?? '口座の残高に未反映'}</div>
    </div>
    <strong className={entry.amountYen > 0 ? 'money-schedule__income' : undefined}>{entry.amountYen > 0 ? `+${yen(entry.amountYen)}` : amountLabel(entry.amountYen)}</strong>
  </li>)}</ul>
}

export function ScheduleScreen({ onSplit, onWallet, onPlanning, compact = false }: ScheduleScreenProps) {
  const { cashAccounts, expenses, prepaidCharges, cardStatements, accountTransfers, expenseRefunds, cardWithdrawals, paymentMethods, settlements } = useStore()
  const [timestamp, setTimestamp] = useState(Date.now)
  const [monthIndex, setMonthIndex] = useState<number>()
  const [simulationOpen, setSimulationOpen] = useState(false)
  useEffect(() => {
    const refresh = () => setTimestamp(Date.now())
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  const asOf = Math.max(timestamp, Date.now())
  const today = new Date(asOf)
  const thisMonth = today.getFullYear() * 12 + today.getMonth()
  const selectedMonth = Math.max(thisMonth, monthIndex ?? thisMonth)
  const year = Math.floor(selectedMonth / 12)
  const month = selectedMonth % 12
  const forecast = useMemo(() => buildAccountForecast({
    cashAccounts, expenses, prepaidCharges, cardStatements, accountTransfers, expenseRefunds, cardWithdrawals, paymentMethods, settlements,
  }, asOf, year, month), [
    cashAccounts, expenses, prepaidCharges, cardStatements, accountTransfers, expenseRefunds, cardWithdrawals, paymentMethods, settlements, asOf, year, month,
  ])
  const names = new Map(cashAccounts.filter((account) => !account.deleted).map((account) => [account.id, account.name]))
  const missingAccountCount = forecast.events.filter((entry) => entry.accountId === undefined).length
  const headingId = useId()
  const breakdown = <dl className="money-schedule__balances">{forecast.accounts.map(({ account, startBalance, endBalance, firstShortage }) => <div key={account.id}>
    <dt>{account.name}{firstShortage && <small>{dateLabel(firstShortage.date)}に{yen(firstShortage.amountYen)}不足見込み</small>}</dt>
    <dd>
      <span>{startBalance === undefined ? '開始前' : amountLabel(startBalance)}</span>
      <span aria-hidden="true">→</span>
      <strong aria-label={`月末見込み ${amountLabel(endBalance)}`}>{amountLabel(endBalance)}</strong>
    </dd>
  </div>)}</dl>
  const links = [
    { icon: peopleOutline, label: '割り勘の管理', action: onSplit },
    { icon: walletOutline, label: '決済・口座', action: onWallet },
    { icon: pieChartOutline, label: '予算・定期入力', action: () => onPlanning(year, month + 1) },
  ]

  const content = <section className={`money-schedule${compact ? ' money-schedule--compact' : ''}`} aria-labelledby={headingId}>
    {compact ? <header className="money-schedule__title">
      <h2 id={headingId}>お金の予定</h2>
      <IonIcon icon={calendarOutline} aria-hidden="true" />
    </header> : <Typography component="h1" id={headingId} sx={visuallyHidden}>お金の予定</Typography>}

    <div className="money-schedule__months">
      <button type="button" aria-label="前の月" disabled={selectedMonth === thisMonth} onClick={() => setMonthIndex(selectedMonth - 1)}><IonIcon icon={chevronBack} aria-hidden="true" /></button>
      <strong aria-live="polite">{year}年{month + 1}月</strong>
      <button type="button" aria-label="次の月" onClick={() => setMonthIndex(selectedMonth + 1)}><IonIcon icon={chevronForward} aria-hidden="true" /></button>
    </div>

    <div className="money-schedule__forecast">
      <h2>口座残高の見込み</h2>
      {forecast.accounts.length === 0 ? <div className="money-schedule__empty">
        <IonIcon icon={walletOutline} aria-hidden="true" />
        <p>口座・財布を登録すると、引き落とし後の残高を確認できます。</p>
        <button type="button" onClick={onWallet}>決済・口座を開く<IonIcon icon={chevronForward} aria-hidden="true" /></button>
      </div> : <>
        <div className="money-schedule__total"><span>{dateLabel(forecast.end)}時点の合計</span><strong>{amountLabel(forecast.points[forecast.points.length - 1].balance)}</strong></div>
        <BalanceChart forecast={forecast} />
        {forecast.shortage && <div className="money-schedule__warning">
          <IonIcon icon={alertCircleOutline} aria-hidden="true" />
          <span>{dateLabel(forecast.shortage.date)}に{forecast.shortage.account.name}で<strong>{yen(forecast.shortage.amountYen)}</strong>不足する見込み</span>
        </div>}
        {compact ? <details className="money-schedule__detail"><summary>口座ごとの内訳</summary>{breakdown}<p className="money-schedule__subtle">手入力の残高・入出金とカード請求に基づく見込みです。</p></details> : <div className="money-schedule__breakdown"><h3>口座ごとの内訳</h3>{breakdown}</div>}
        {!compact && <p className="money-schedule__subtle">開始時点 → 月末の見込み。手入力の残高・入出金と、確定・見込みのカード引き落としから日ごとに計算します。</p>}
        <Button variant="outline" aria-haspopup="dialog" size="small"
          startIcon={<IonIcon icon={basketOutline} aria-hidden="true" />}
          sx={{ mt: 1.25, width: 'auto', maxWidth: '100%' }} onClick={() => setSimulationOpen(true)}>
          買い物シミュレーション
        </Button>
      </>}
    </div>

    <div className="money-schedule__upcoming">
      <h2>これからの予定</h2>
      {missingAccountCount > 0 && <p className="money-schedule__subtle">反映先の口座がない{missingAccountCount}件は残高の見込みから外しています。</p>}
      {forecast.events.length > 0 ? <>
        <ForecastEntries entries={compact ? forecast.events.slice(0, 3) : forecast.events} names={names} />
        {compact && forecast.events.length > 3 && <details className="money-schedule__detail">
          <summary>残り{forecast.events.length - 3}件の予定</summary>
          <ForecastEntries entries={forecast.events.slice(3)} names={names} />
        </details>}
      </> : <p className="money-schedule__subtle">この期間の入出金・引き落としの予定はありません。</p>}
      {forecast.overdue.length > 0 && <details className="money-schedule__detail">
        <summary>期日を過ぎたカード支払い（{forecast.overdue.length}件）</summary>
        <p className="money-schedule__subtle">支払い記録がないため、今後の残高には未反映です。</p>
        <ForecastEntries entries={forecast.overdue} names={names} />
      </details>}
    </div>

    {!compact && <nav aria-label="お金の管理" className="money-schedule__links">{links.map(({ icon, label, action }) => <button key={label} type="button" onClick={action}>
      <IonIcon icon={icon} aria-hidden="true" /><span>{label}</span><IonIcon className="money-schedule__chevron" icon={chevronForward} aria-hidden="true" />
    </button>)}</nav>}
    {simulationOpen && <PurchaseSimulationDialog forecast={forecast} hideAmounts={localStorage.getItem('kakeibo:hide-overview') === '1'} onClose={() => setSimulationOpen(false)} />}
  </section>

  return compact ? content : <Screen>{content}</Screen>
}
