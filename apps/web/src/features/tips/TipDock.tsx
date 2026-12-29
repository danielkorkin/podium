import type { JSX } from 'react'
import { useCallback, useContext } from 'react'
import { TipContext } from './tip-context'

/**
 * Where tips open: a slot in the sidebar, under the work list. The card takes
 * its own room there, so it covers no row, chat or terminal. Without a visible
 * slot (the sidebar is folded away) a tip opens beside the thing it points at.
 */
export function TipDock(): JSX.Element {
  const engine = useContext(TipContext)
  const ref = useCallback((element: HTMLDivElement | null) => engine?.setDock(element), [engine])
  return <div ref={ref} data-tip-dock="" className="tip-dock" />
}
