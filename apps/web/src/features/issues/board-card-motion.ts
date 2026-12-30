import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { EASE_OUT_CSS, MOTION_STRUCTURE_MS } from '@/lib/motion/tokens'
import type { VirtualIssueItem } from './use-bounded-virtual-list'

type Point = { x: number; y: number }

/** A card's two columns may commit in either order, but in the same moment. */
const SAME_MOVE_MS = 100
/** Past this many changes at once the column was refilled, not moved in. */
const FEW = 3

/**
 * Where a card came from, so its new column can bring it in from there. A column
 * that loses a card says where it stood; the column that gains it asks. The board
 * holds one of these, and no geometry is read until a card has actually moved.
 */
export function createCardMoves() {
  const left = new Map<string, { from: Point; at: number }>()
  const waiting = new Map<string, { play: (from: Point) => void; at: number }>()
  const fresh = (at: number): boolean => performance.now() - at < SAME_MOVE_MS
  return {
    /** The card stood here. A dropped card stood under the pointer, which wins. */
    leave(id: string, from: Point): void {
      const arrival = waiting.get(id)
      waiting.delete(id)
      if (arrival && fresh(arrival.at)) {
        arrival.play(from)
        return
      }
      const known = left.get(id)
      if (!known || !fresh(known.at)) left.set(id, { from, at: performance.now() })
    },
    arrive(id: string, play: (from: Point) => void): void {
      const departure = left.get(id)
      left.delete(id)
      if (departure && fresh(departure.at)) play(departure.from)
      else waiting.set(id, { play, at: performance.now() })
    },
  }
}

type CardMoves = ReturnType<typeof createCardMoves>
export const CardMovesContext = createContext<CardMoves | null>(null)

const slide = (element: Element | null | undefined, x: number, y: number, add = false): void => {
  if (!element || typeof element.animate !== 'function' || (x === 0 && y === 0)) return
  element.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }], {
    duration: MOTION_STRUCTURE_MS,
    easing: EASE_OUT_CSS,
    // A row's own place is a transform too; the slide goes on top of it.
    composite: add ? 'add' : 'replace',
  })
}

/**
 * One card came or went: it slides in from the side it came from, and its
 * neighbours close up or make room. A changed filter or order is a new list and
 * is simply there, and so is everything on first paint.
 */
export function useCardMotion({
  ids,
  items,
  list,
  scroll,
}: {
  ids: readonly string[]
  items: readonly VirtualIssueItem[]
  /** Changes when the column shows another list rather than a changed one. */
  list: string
  scroll: { readonly current: HTMLElement | null }
}): void {
  const moves = useContext(CardMovesContext)
  const last = useRef({ ids, items, list, top: 0 })
  useLayoutEffect(() => {
    const before = last.current
    const root = scroll.current
    const changed = before.ids !== ids && root !== null
    const top = changed ? root.scrollTop : before.top
    last.current = { ids, items, list, top }
    if (!changed || before.list !== list) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const had = new Set(before.ids)
    const has = new Set(ids)
    const came = ids.filter((id) => !had.has(id))
    const gone = before.ids.filter((id) => !has.has(id))
    if (came.length + gone.length === 0 || came.length > FEW || gone.length > FEW) return

    const old = new Map(before.items.map((item) => [item.key, item.start - before.top]))
    const box = root.getBoundingClientRect()
    for (const id of gone) {
      const y = old.get(id)
      if (y !== undefined) moves?.leave(id, { x: box.left, y: box.top + y })
    }
    for (const item of items) {
      const row = root.querySelector(`[data-virtual-index="${item.index}"]`)
      const y = item.start - top
      const from = old.get(item.key)
      if (from !== undefined) slide(row, 0, from - y, true)
      else if (!had.has(item.key))
        moves?.arrive(item.key, (point) => {
          // The column clips its cards, so past its own width there is nothing to see.
          const x = Math.max(-box.width, Math.min(box.width, point.x - box.left))
          slide(row?.firstElementChild, x, Math.abs(x) < box.width ? point.y - box.top - y : 0)
          // Over the neighbours that make room for it, not under them.
          row?.animate?.([{ zIndex: 1 }, { zIndex: 1 }], MOTION_STRUCTURE_MS)
        })
    }
  })

  // Kept in step with the reader's own scrolling, which moves nothing by itself.
  useLayoutEffect(() => {
    const root = scroll.current
    if (!root) return
    const note = (): void => {
      last.current.top = root.scrollTop
    }
    note()
    root.addEventListener('scroll', note, { passive: true })
    return () => root.removeEventListener('scroll', note)
  }, [scroll])
}
