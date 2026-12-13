const sections = ['recent', 'schedule', 'month', 'balance', 'daily', 'categories'] as const

export type HomeSection = typeof sections[number]
export type OptionalHomeSection = Exclude<HomeSection, 'month'>

export interface HomeLayout {
  order: HomeSection[]
  hidden: OptionalHomeSection[]
}

export const initialHomeLayout = (): HomeLayout => ({ order: [...sections], hidden: [] })

export const homeLayoutStorageKey = (uid?: string) =>
  uid ? `kakeibo:home-layout:v1:account:${uid}` : 'kakeibo:home-layout:v1:guest'

function knownSection(value: unknown): value is HomeSection {
  return sections.some((section) => section === value)
}

export function readHomeLayout(value: string | null): HomeLayout {
  if (!value) return initialHomeLayout()
  try {
    const saved = JSON.parse(value) as { order?: unknown; hidden?: unknown } | null
    const order = Array.isArray(saved?.order) ? saved.order.filter(knownSection) : []
    const hidden = Array.isArray(saved?.hidden)
      ? saved.hidden.filter((item): item is OptionalHomeSection => knownSection(item) && item !== 'month')
      : []
    return { order: [...new Set([...order, ...sections])], hidden: [...new Set(hidden)] }
  } catch {
    return initialHomeLayout()
  }
}

export function moveHomeSection(order: HomeSection[], section: HomeSection, direction: -1 | 1) {
  const index = order.indexOf(section)
  const next = index + direction
  if (index < 0 || next < 0 || next >= order.length) return order
  const updated = [...order]
  updated[index] = order[next]
  updated[next] = section
  return updated
}

export function homeSectionRows({ order, hidden }: HomeLayout): HomeSection[][] {
  const visible = order.filter((section) => section === 'month' || !hidden.includes(section))
  const rows: HomeSection[][] = []
  for (const section of visible) {
    const last = rows[rows.length - 1]
    const previous = last?.[0]
    if (last?.length === 1 && (
      previous === 'recent' && section === 'schedule' || previous === 'schedule' && section === 'recent' ||
      previous === 'daily' && section === 'categories' || previous === 'categories' && section === 'daily'
    )) last.push(section)
    else rows.push([section])
  }
  return rows
}
