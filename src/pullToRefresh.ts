import { useEffect, useState, type RefObject } from 'react'

/** Finger travel after which letting go refreshes. */
export const PULL_THRESHOLD_PX = 72
const SLOP_PX = 8

/** The indicator follows the finger at half speed and never leaves the top of the screen. */
export const pullOffset = (travel: number) => Math.min(PULL_THRESHOLD_PX, Math.max(0, travel - SLOP_PX) / 2 + (travel > SLOP_PX ? 8 : 0))
export const pullIsVertical = (dx: number, dy: number) => dy > SLOP_PX && dy > Math.abs(dx) * 1.5

export interface PullState { offset: number; ready: boolean; refreshing: boolean }
const IDLE: PullState = { offset: 0, ready: false, refreshing: false }

/**
 * Pulling an already scrolled-to-top page down runs `refresh`. Touch only: the
 * listeners are passive, so normal scrolling is never delayed.
 */
export function usePullToRefresh(scroller: RefObject<HTMLElement | null>, enabled: boolean, refresh: () => Promise<unknown>): PullState {
  const [state, setState] = useState(IDLE)
  useEffect(() => {
    const host = scroller.current
    if (!host || !enabled) return
    let start: { x: number; y: number } | null = null
    let travel = 0
    let running = false
    let mounted = true
    const show = (next: PullState) => { if (mounted) setState(next) }
    const cancel = () => {
      if (start && !running) show(IDLE)
      start = null
      travel = 0
    }
    const begin = (event: TouchEvent) => {
      const target = event.target as Element | null
      if (running || event.touches.length !== 1 || host.scrollTop > 0 || target?.closest('input, textarea, select, ion-reorder, [data-no-pull]')) return
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY }
      travel = 0
    }
    const move = (event: TouchEvent) => {
      if (!start) return
      const dx = event.touches[0].clientX - start.x
      const dy = event.touches[0].clientY - start.y
      // A sideways swipe, a scroll or a second finger is not a pull.
      if (event.touches.length !== 1 || host.scrollTop > 0 || (travel === 0 && Math.abs(dx) > SLOP_PX && !pullIsVertical(dx, dy))) return cancel()
      if (travel === 0 && !pullIsVertical(dx, dy)) return
      travel = Math.max(1, dy)
      show({ offset: pullOffset(dy), ready: dy >= PULL_THRESHOLD_PX, refreshing: false })
    }
    const end = () => {
      if (!start || travel < PULL_THRESHOLD_PX) return cancel()
      start = null
      travel = 0
      running = true
      show({ offset: 48, ready: true, refreshing: true })
      void refresh().catch(() => undefined).finally(() => { running = false; show(IDLE) })
    }
    host.addEventListener('touchstart', begin, { passive: true })
    host.addEventListener('touchmove', move, { passive: true })
    host.addEventListener('touchend', end)
    host.addEventListener('touchcancel', cancel)
    return () => {
      mounted = false
      host.removeEventListener('touchstart', begin)
      host.removeEventListener('touchmove', move)
      host.removeEventListener('touchend', end)
      host.removeEventListener('touchcancel', cancel)
      setState(IDLE)
    }
  }, [scroller, enabled, refresh])
  return state
}
