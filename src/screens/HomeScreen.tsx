import { IonAvatar, IonButton, IonCard, IonIcon, IonItem, IonLabel, IonList } from '@ionic/react'
import { chevronBack, chevronForward, personOutline, receiptOutline, walletOutline } from 'ionicons/icons'
import { CategoryChart, DailyChart } from '../components/Charts'
import { yen } from '../components/ui'
import { useStore } from '../store'
import { DEFAULT_TITLE, TYPE_INCOME } from '../types'
import './HomeScreen.css'

const recentDate = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric' })

export function HomeScreen({ onAddExpense }: { onAddExpense: () => void }) {
  const s = useStore()
  const { summary, month } = s
  const daysInMonth = new Date(month.year, month.month, 0).getDate()
  const monthStart = new Date(month.year, month.month - 1, 1).getTime()
  const monthEnd = new Date(month.year, month.month, 1).getTime()
  const today = new Date()
  const todayInMonth = today.getFullYear() === month.year && today.getMonth() === month.month - 1 ? today.getDate() : undefined
  const recentExpenses = s.expenses
    .filter((expense) => expense.purchasedAtMillis >= monthStart && expense.purchasedAtMillis < monthEnd)
    .slice(0, 3)
  const hasMonthlyRecords = summary.dailyTotals.size > 0 || recentExpenses.length > 0

  return (
    <div className="ledger-home">
      <div className="ledger-home__months">
        <IonButton fill="clear" type="button" aria-label="前の月" onClick={s.prevMonth}>
          <IonIcon slot="icon-only" icon={chevronBack} aria-hidden="true" />
        </IonButton>
        <span aria-live="polite">{month.year}年{month.month}月</span>
        <IonButton fill="clear" type="button" aria-label="次の月" onClick={s.nextMonth}>
          <IonIcon slot="icon-only" icon={chevronForward} aria-hidden="true" />
        </IonButton>
      </div>

      <section aria-labelledby="home-monthly-balance">
        <IonCard className="ledger-home__card ledger-home__summary">
          <h2 id="home-monthly-balance">今月の収支</h2>
          <p className="ledger-home__balance" data-negative={summary.balance < 0}>{yen(summary.balance)}</p>
          <dl className="ledger-home__totals">
            <div>
              <dt>収入</dt>
              <dd>{yen(summary.incomeTotal)}</dd>
            </div>
            <div>
              <dt>支出</dt>
              <dd>{yen(summary.expenseTotal)}</dd>
            </div>
          </dl>
        </IonCard>
      </section>

      {hasMonthlyRecords ? <>
        <section aria-labelledby="home-daily-expenses">
          <h2 id="home-daily-expenses" className="ledger-home__heading">日別の支出</h2>
          <IonCard className="ledger-home__card ledger-home__chart">
            <DailyChart
              key={`${month.year}-${month.month}`}
              data={summary.dailyTotals}
              daysInMonth={daysInMonth}
              today={todayInMonth}
              compact
            />
          </IonCard>
        </section>

        {recentExpenses.length > 0 && (
          <section aria-labelledby="home-recent-entries">
            <h2 id="home-recent-entries" className="ledger-home__heading">最近の明細</h2>
            <IonCard className="ledger-home__card">
              <IonList role="list" className="ledger-home__recent">
                {recentExpenses.map((expense, index) => {
                  const isIncome = expense.type === TYPE_INCOME
                  return (
                    <IonItem key={expense.id} role="listitem" lines={index === recentExpenses.length - 1 ? 'none' : 'full'}>
                      <IonIcon slot="start" icon={isIncome ? walletOutline : receiptOutline} aria-hidden="true" />
                      <IonLabel className="ion-text-wrap">
                        <h3>{expense.title || expense.category || DEFAULT_TITLE}</h3>
                        <p>{recentDate.format(expense.purchasedAtMillis)}{isIncome && ' · 収入'}</p>
                      </IonLabel>
                      <strong slot="end" className="ledger-home__recent-amount">
                        {yen(isIncome ? expense.amountYen : s.netAmount(expense))}
                      </strong>
                    </IonItem>
                  )
                })}
              </IonList>
            </IonCard>
          </section>
        )}

        <section aria-labelledby="home-category-expenses">
          <h2 id="home-category-expenses" className="ledger-home__heading">品目別の支出</h2>
          <IonCard className="ledger-home__card ledger-home__chart">
            <CategoryChart data={summary.categoryTotals} />
          </IonCard>
        </section>
      </> : (
        <section aria-labelledby="home-empty-month">
          <IonCard className="ledger-home__card ledger-home__empty">
            <h2 id="home-empty-month">この月はまだ記録がありません</h2>
            <IonButton type="button" onClick={onAddExpense}>最初の支出を記録する</IonButton>
          </IonCard>
        </section>
      )}

      {s.account && (
        <div className="ledger-home__greeting">
          <IonAvatar className="ledger-home__avatar" aria-hidden="true">
            {s.account.avatarDataUrl ? <img src={s.account.avatarDataUrl} alt="" /> : <IonIcon icon={personOutline} />}
          </IonAvatar>
          <span>こんにちは、{s.account.nickname}さん</span>
        </div>
      )}
    </div>
  )
}
