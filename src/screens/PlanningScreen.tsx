import { Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { PlanningSections } from '../components/PlanningSections'
import { MonthSwitcher, Screen } from '../components/ui'
import { monthKeyOf } from '../domain/planning'
import { useStore } from '../store'

export function PlanningScreen() {
  const s = useStore()

  return (
    <Screen>
      <div className="planning-screen">
        <Typography component="h1" sx={visuallyHidden}>予算・定期入力</Typography>
        <MonthSwitcher year={s.month.year} month={s.month.month} onPrevious={s.prevMonth} onNext={s.nextMonth} sx={{ mt: 2 }} />
        <PlanningSections key={monthKeyOf(s.month.year, s.month.month)} />
      </div>
    </Screen>
  )
}
