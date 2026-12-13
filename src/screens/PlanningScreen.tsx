import { PlanningSections } from '../components/PlanningSections'
import { LargeTitle, MonthSwitcher, Screen } from '../components/ui'
import { monthKeyOf } from '../domain/planning'
import { useStore } from '../store'

export function PlanningScreen() {
  const s = useStore()

  return (
    <Screen>
      <div className="planning-screen">
        <LargeTitle>予算・定期入力</LargeTitle>
        <MonthSwitcher year={s.month.year} month={s.month.month} onPrevious={s.prevMonth} onNext={s.nextMonth} />
        <PlanningSections key={monthKeyOf(s.month.year, s.month.month)} />
      </div>
    </Screen>
  )
}
