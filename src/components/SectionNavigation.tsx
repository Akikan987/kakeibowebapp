import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IonBadge, IonItem, IonLabel } from '@ionic/react'
import { chevronForward } from 'ionicons/icons'
import { LargeTitle } from './ui'
import { SECTION_BACK_EVENT } from '../sectionNavigation'
import './LedgerControls.css'

export function useSectionNavigation<T extends string>(root: T) {
  const [section, setSection] = useState<T>(root)
  const current = useRef(section)
  const trail = useRef<T[]>([root])
  current.current = section
  const openSection = useCallback((next: T) => {
    if (next === root) trail.current = [root]
    else if (next !== current.current) trail.current.push(next)
    current.current = next
    setSection(next)
  }, [root])
  const goBack = useCallback(() => {
    if (trail.current.length > 1) trail.current.pop()
    const next = trail.current[trail.current.length - 1] ?? root
    current.current = next
    setSection(next)
  }, [root])
  useEffect(() => {
    const back = (event: Event) => {
      if (current.current === root) return
      event.preventDefault()
      goBack()
    }
    window.addEventListener(SECTION_BACK_EVENT, back)
    return () => window.removeEventListener(SECTION_BACK_EVENT, back)
  }, [root, goBack])
  const previous = useRef(section)
  useEffect(() => {
    if (previous.current === section) return
    previous.current = section
    const scrollHost = document.querySelector<HTMLElement>('.kakeibo-content') ?? window
    scrollHost.scrollTo({ top: 0, behavior: 'instant' })
    const frame = window.requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>('main h1')
      heading?.setAttribute('tabindex', '-1')
      heading?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [section])
  const parentSection = trail.current[Math.max(0, trail.current.length - 2)] ?? root
  return { section, parentSection, openSection }
}

export function NavigationRow({ title, description, onClick, icon, badge, count }: {
  title: string; description?: string; onClick: () => void; icon?: ReactNode
  /** Something to act on. */
  badge?: string | number
  /** How many there are; shown quietly. */
  count?: string | number
}) {
  return (
    <IonItem button type="button" detail detailIcon={chevronForward} lines="none" className="ledger-nav-row" onClick={onClick}>
      {icon && <span slot="start" className="ledger-nav-icon" aria-hidden="true">{icon}</span>}
      <IonLabel className="ion-text-wrap">
        <strong>{title}</strong>
        {description && <p>{description}</p>}
      </IonLabel>
      {count !== undefined && <span slot="end" className="ledger-nav-count">{count}</span>}
      {badge !== undefined && <IonBadge slot="end">{badge}</IonBadge>}
    </IonItem>
  )
}

export function SectionPageHeader({ title, parentLabel, onParentChange }: {
  title: string
  parentLabel: string
  onParentChange: (label: string | null) => void
}) {
  useLayoutEffect(() => {
    onParentChange(parentLabel)
    return () => onParentChange(null)
  }, [onParentChange, parentLabel])

  return <LargeTitle>{title}</LargeTitle>
}
