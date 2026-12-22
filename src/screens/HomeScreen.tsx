import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMediaQuery } from '@mui/material'
import { IonAvatar, IonButton, IonCard, IonIcon } from '@ionic/react'
import { basketOutline, cafeOutline, calendarOutline, chevronBack, chevronForward, createOutline, eyeOffOutline, eyeOutline, mailOutline, receiptOutline, settingsOutline, trainOutline, walletOutline } from 'ionicons/icons'
import { CategoryChart, DailyChart } from '../components/Charts'
import { HomeLayoutEditor } from '../components/HomeLayoutEditor'
import { yen } from '../components/ui'
import { useStore, type ExpenseDraft } from '../store'
import { DEFAULT_TITLE, TYPE_INCOME } from '../types'
import { todayOverview } from '../domain/today'
import { homeLayoutStorageKey, homeSectionRows, initialHomeLayout, readHomeLayout, type HomeLayout, type HomeSection } from '../domain/homeLayout'
import { gmailRequest, type GmailStatus } from '../imports/gmail'
import { ScheduleScreen } from './ScheduleScreen'
import { entryFromExpense } from '../entries/fromExpense'
import './HomeScreen.css'

const recentDate = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })
const budgetPercent = new Intl.NumberFormat('ja-JP', { style: 'percent', maximumFractionDigits: 1 })
const signedYen = (value: number) => (value < 0 ? '−' : '') + yen(Math.abs(value))
function expenseIcon(text: string) {
  if (/電車|鉄道|交通|バス/.test(text)) return trainOutline
  if (/カフェ|喫茶|コーヒー/.test(text)) return cafeOutline
  if (/スーパー|食品|食費|日用品/.test(text)) return basketOutline
  return receiptOutline
}

type HomeProps = {
  onAddExpense: () => void
  onEdit: (draft: ExpenseDraft) => void
  onSettings: () => void
  onCandidates: () => void
  onHistory: () => void
  onSchedule: () => void
  onSplit: () => void
  onWallet: () => void
  onPlanning: (year: number, month: number) => void
  syncStatus: ReactNode
}

function useCandidateCount() {
  const { account } = useStore()
  const [count, setCount] = useState(0)
  const uid = account?.uid
  const token = account?.token
  useEffect(() => {
    setCount(0)
    if (!uid || !token) return
    let active = true
    let request = 0
    const refresh = () => {
      if (document.hidden || !navigator.onLine) return
      const revision = ++request
      void gmailRequest<GmailStatus>({ uid, token }, 'gmail/status').then(status => {
        if (active && request === revision) setCount(status.connected && Number.isSafeInteger(status.pendingCount) ? status.pendingCount : 0)
      }).catch(() => { if (active && request === revision) setCount(0) })
    }
    const start = window.setTimeout(refresh, 100)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    return () => {
      active = false
      window.clearTimeout(start)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [uid, token])
  return count
}

export function HomeScreen(props: HomeProps) {
  const { account } = useStore()
  const layoutKey = homeLayoutStorageKey(account?.uid)
  return <HomeForOwner key={layoutKey} layoutKey={layoutKey} {...props} />
}

function HomeForOwner({ layoutKey, onAddExpense, onSettings, onCandidates, onEdit, onHistory, onSchedule, syncStatus, ...actions }: HomeProps & { layoutKey: string }) {
  const s = useStore()
  const { summary, month } = s
  const desktop = useMediaQuery('(min-width: 1024px)')
  const pending = useCandidateCount()
  const [today, setToday] = useState(() => new Date())
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem('kakeibo:hide-overview') === '1' } catch { return false }
  })
  const [layout, setLayout] = useState(() => {
    try { return readHomeLayout(localStorage.getItem(layoutKey)) } catch { return initialHomeLayout() }
  })
  const [editingLayout, setEditingLayout] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)

  const closeLayout = () => {
    setEditingLayout(false)
    window.requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }))
  }

  const saveLayout = (next: HomeLayout) => {
    try {
      localStorage.setItem(layoutKey, JSON.stringify(next))
    } catch {
      return false
    }
    setLayout(next)
    closeLayout()
    return true
  }
  useEffect(() => {
    const update = () => setToday(new Date())
    const timer = window.setInterval(update, 60000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  const monthKey = `${month.year}-${String(month.month).padStart(2, '0')}`
  const budget = s.budgets.find(b => b.monthKey === monthKey && b.category === '')?.amountYen
  const { current, daysInMonth, remaining, daily, time, greeting } = todayOverview(today, month, budget, summary.expenseTotal)
  const todayInMonth = current ? today.getDate() : undefined
  const monthStart = new Date(month.year, month.month - 1, 1).getTime()
  const monthEnd = new Date(month.year, month.month, 1).getTime()
  const recent = []
  const cutoff = current ? Date.now() : monthEnd - 1
  for (const entry of s.expenses) {
    if (entry.purchasedAtMillis < monthStart) break
    if (entry.purchasedAtMillis <= cutoff) recent.push(entry)
    if (recent.length === (desktop ? 5 : 3)) break
  }
  const money = (amount: number) => hidden ? '••••' : signedYen(amount)
  const period = current ? '今月' : `${month.year}年${month.month}月`
  const showCharts = !hidden && (recent.length > 0 || summary.dailyTotals.size > 0)
  const budgetUsed = !hidden && budget !== undefined && budget > 0
    ? Math.max(0, summary.expenseTotal) / budget
    : undefined
  // Without a budget the summary at the top already shows the balance.
  const balanceInHero = daily === undefined
  const panels: Record<HomeSection, ReactNode> = {
    recent: <section className="today-panel" aria-labelledby="home-recent-entries">
      <div className="today-panel__head">
        <h2 id="home-recent-entries">{current ? '最近の明細' : period + 'の明細'}</h2>
        <button type="button" onClick={onHistory}>すべて見る<IonIcon icon={chevronForward} /></button>
      </div>
      {pending > 0 && <button type="button" className="today-mail" onClick={onCandidates}>
        <IonIcon icon={mailOutline} />明細候補が{pending}件<span>確認する<IonIcon icon={chevronForward} /></span>
      </button>}
      {recent.length ? recent.map(expense => {
        const income = expense.type === TYPE_INCOME
        const name = expense.title || expense.category || DEFAULT_TITLE
        const amount = income ? expense.amountYen : -s.netAmount(expense)
        return <button type="button" className="today-row" key={expense.id} onClick={() => onEdit(entryFromExpense(expense, s.splitsOfExpense(expense.id)))}>
          <IonIcon icon={income ? walletOutline : expenseIcon(name + expense.category)} aria-hidden="true" />
          <span className="today-row__details">
            <span className="today-row__name">{name}</span>
            <small><time>{recentDate.format(expense.purchasedAtMillis)}</time> ・ {income ? '収入' : s.paymentMethodName(expense.paymentMethodId)}</small>
          </span>
          <strong data-positive={amount > 0}>{!hidden && amount > 0 && '+'}{money(amount)}</strong>
        </button>
      }) : <div className="ledger-home__empty">
        <p>{summary.dailyTotals.size ? '今日までの明細はありません' : 'この月はまだ記録がありません'}</p>
        <IonButton fill="outline" type="button" onClick={onAddExpense}>支出を記録する</IonButton>
      </div>}
    </section>,
    schedule: desktop && !hidden
      ? <div className="today-panel"><ScheduleScreen compact {...actions} /></div>
      : <button type="button" className="today-jump" onClick={onSchedule}><IonIcon icon={calendarOutline} />お金の予定・割り勘<IonIcon icon={chevronForward} /></button>,
    month: <div className="ledger-home__months">
      <IonButton fill="clear" type="button" aria-label="前の月" onClick={s.prevMonth}>
        <IonIcon slot="icon-only" icon={chevronBack} aria-hidden="true" />
      </IonButton>
      <span aria-live="polite">{month.year}年{month.month}月</span>
      <IonButton fill="clear" type="button" aria-label="次の月" onClick={s.nextMonth}>
        <IonIcon slot="icon-only" icon={chevronForward} aria-hidden="true" />
      </IonButton>
    </div>,
    balance: !hidden && <section aria-labelledby="home-monthly-balance">
      <IonCard className="ledger-home__card ledger-home__summary">
        <h2 id="home-monthly-balance">{period}の{balanceInHero ? '収入と支出' : '収支'}</h2>
        {!balanceInHero && <p className="ledger-home__balance" data-negative={summary.balance < 0}>{money(summary.balance)}</p>}
        <dl className="ledger-home__totals">
          <div><dt>収入</dt><dd>{yen(summary.incomeTotal)}</dd></div>
          <div><dt>支出</dt><dd>{yen(summary.expenseTotal)}</dd></div>
        </dl>
      </IonCard>
    </section>,
    daily: showCharts && <section aria-labelledby="home-daily-expenses">
      <h2 id="home-daily-expenses" className="ledger-home__heading">日別の支出</h2>
      <IonCard className="ledger-home__card ledger-home__chart">
        <DailyChart key={monthKey} data={summary.dailyTotals} daysInMonth={daysInMonth} today={todayInMonth} compact />
      </IonCard>
    </section>,
    categories: showCharts && <section aria-labelledby="home-category-expenses">
      <h2 id="home-category-expenses" className="ledger-home__heading">品目別の支出</h2>
      <IonCard className="ledger-home__card ledger-home__chart">
        <CategoryChart data={summary.categoryTotals} />
      </IonCard>
    </section>,
  }
  const rows = homeSectionRows({ ...layout, order: layout.order.filter((section) => panels[section]) })
  return (
    <div className="ledger-home" data-time={time}>
      <header className="ledger-home__greeting">
        <div>
          <h1>{greeting}{s.account?.nickname && <span>{desktop && '、'}{s.account.nickname}さん</span>}</h1>
          <time>{fullDate.format(today)}</time>
        </div>
        <div className="ledger-home__actions">
          {syncStatus}
          <button type="button" aria-label="設定を開く" onClick={onSettings}>
            {s.account?.avatarDataUrl ? <IonAvatar><img src={s.account.avatarDataUrl} alt="" /></IonAvatar> : <IonIcon icon={settingsOutline} />}
          </button>
        </div>
      </header>

      <section className="today-hero" aria-label="家計の概要">
        <div className="today-hero__lead">
          <h2>{balanceInHero ? period + 'の収支' : '今日の予算目安'}</h2>
          <div><strong>{money(daily ?? summary.balance)}</strong>
            <button type="button" aria-label={hidden ? 'ホームの金額を表示' : 'ホームの金額を隠す'} onClick={() => {
              setHidden(!hidden)
              try { localStorage.setItem('kakeibo:hide-overview', hidden ? '0' : '1') } catch { /* Keep the current view usable. */ }
            }}><IonIcon icon={hidden ? eyeOffOutline : eyeOutline} /></button>
          </div>
        </div>
        <button type="button" className="today-hero__budget" onClick={() => actions.onPlanning(month.year, month.month)}>
          <span>{period}の{remaining !== undefined && remaining < 0 ? '予算超過' : '残り予算'}</span>
          <strong>{remaining === undefined ? '予算を設定' : money(Math.abs(remaining))}<IonIcon icon={chevronForward} /></strong>
          {budgetUsed !== undefined && <>
            <progress max={1} value={Math.min(budgetUsed, 1)} aria-hidden="true" />
            <small className="today-hero__usage">予算の{budgetPercent.format(budgetUsed)}を使用</small>
          </>}
        </button>
      </section>

      {!current && <button type="button" className="today-return" onClick={s.currentMonth}>今月に戻る</button>}
      <div className="today-sections">
        {rows.flatMap((row) => row.map((section) => <div
          className="today-sections__block" data-home-section={section} data-paired={row.length === 2 || undefined} key={section}
        >{panels[section]}</div>))}
      </div>
      <button className="ledger-home__edit" type="button" ref={editButton} onClick={() => setEditingLayout(true)}>
        <IonIcon icon={createOutline} aria-hidden="true" />ホームを編集
      </button>
      {editingLayout && <HomeLayoutEditor layout={layout} onClose={closeLayout} onSave={saveLayout} />}
    </div>
  )
}
