import { useCallback, useSyncExternalStore } from 'react'
import { FLIGHT_DECK_SIZING } from './flight-deck-display'

/**
 * THE AGENT PANE NEVER GOES BELOW 480 PX. When the window is too narrow for
 * every open column, they give way in this order:
 *
 *  1. The flight deck narrows to its smallest width.
 *  2. The flight deck becomes its strip. The saved preference is not touched, so
 *     it comes back with the space.
 *  3. The side panel narrows to its smallest width, then the work list.
 *  4. With a side panel open in a very narrow window, the work list steps away
 *     until the panel closes.
 *
 * The stylesheet does the narrowing (`[data-work-columns]` in shell.css); this
 * file decides the folds and the floor the columns share.
 *
 * Nothing ever covers the pane, except the flight deck for the moment you open
 * it from its strip.
 */
export const PANE_MIN = 480
/** `.native-agents-pane` padding, left and right. */
const PANE_GUTTER = 26
const RAIL = 46
const DECK_STRIP = 44
/** The work list's own width, and the least it is squeezed to. */
const SIDEBAR = 306
const SIDEBAR_FLOOR = 224
/** The side panel's own width, and its least. */
const DOCK = 316
const DOCK_MIN = 280

export interface OpenColumns {
  /** The selected task has a flight deck, open or folded. */
  deck: boolean
  /** The flight deck's preference is open. */
  deckOpen: boolean
  dock: boolean
}

export interface WorkColumns {
  deckFits: boolean
  sidebarAway: boolean
}

const PANE = PANE_MIN + PANE_GUTTER

export function workColumns(width: number, open: OpenColumns): WorkColumns {
  const beside = width - RAIL - PANE
  return {
    // The deck folds before it takes anything from the panel or the work list.
    deckFits: beside - SIDEBAR - (open.dock ? DOCK : 0) >= FLIGHT_DECK_SIZING.min,
    sidebarAway: open.dock && beside - SIDEBAR_FLOOR - DOCK_MIN < (open.deck ? DECK_STRIP : 0),
  }
}

/** What the columns beside the work list need, so that list gives way and the pane does not. */
export function workColumnsMin(open: OpenColumns, columns: WorkColumns): string {
  const deck = !open.deck
    ? 0
    : open.deckOpen && columns.deckFits
      ? FLIGHT_DECK_SIZING.min
      : DECK_STRIP
  const wanted = PANE + deck + (open.dock ? DOCK_MIN : 0)
  // Never more than the window holds, or the panel rail would leave the screen.
  const held = RAIL + (columns.sidebarAway ? 0 : SIDEBAR_FLOOR)
  return `min(${wanted}px, 100vw - ${held}px)`
}

const subscribe = (notify: () => void): (() => void) => {
  window.addEventListener('resize', notify)
  return () => window.removeEventListener('resize', notify)
}

/** Re-renders when an answer changes, not on every pixel of a window drag. */
export function useWorkColumns(open: OpenColumns): WorkColumns {
  const { deck, deckOpen, dock } = open
  const read = useCallback(() => {
    const now = workColumns(window.innerWidth, { deck, deckOpen, dock })
    return (now.deckFits ? 1 : 0) + (now.sidebarAway ? 2 : 0)
  }, [deck, deckOpen, dock])
  const bits = useSyncExternalStore(subscribe, read)
  return { deckFits: (bits & 1) !== 0, sidebarAway: (bits & 2) !== 0 }
}
