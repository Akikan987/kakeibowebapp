export function todayOverview(date: Date, selected: { year: number; month: number }, budget: number | undefined, spent: number) {
  const current = date.getFullYear() === selected.year && date.getMonth() + 1 === selected.month
  const daysInMonth = new Date(selected.year, selected.month, 0).getDate()
  const daysLeft = current ? daysInMonth - date.getDate() + 1 : undefined
  const remaining = budget === undefined ? undefined : budget - spent
  const daily = remaining === undefined || !daysLeft ? undefined : Math.max(0, Math.floor(remaining / daysLeft))
  const hour = date.getHours()
  const time = hour < 5 || hour >= 19 ? 'night' : hour < 11 ? 'morning' : hour < 16 ? 'day' : 'evening'
  const greeting = time === 'morning' ? 'おはようございます' : hour >= 11 && hour < 18 ? 'こんにちは' : 'こんばんは'
  return { current, daysInMonth, remaining, daily, time, greeting }
}
