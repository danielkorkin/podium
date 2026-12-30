import { type JSX, type ReactNode, useLayoutEffect, useRef } from 'react'
import { EASE_OUT_CSS, MOTION_STRUCTURE_MS } from './tokens'

/**
 * Space for something that comes and goes among other things: it opens when the
 * thing arrives and closes once it is dealt with, so what lies around it is seen
 * to move instead of being somewhere else. The content itself is there, and
 * usable, from the first frame; only the room around it takes its time.
 *
 * Nothing moves on first paint, for another `owner`, on a change of width, or
 * with Reduce Motion on.
 */
export function FoldSpace({
  owner,
  resizes = false,
  children,
}: {
  /** Whose content this is. Another owner's is a new view, not a change. */
  owner?: string | undefined
  /** Follow every change of height too, for content nobody types in. */
  resizes?: boolean
  children: ReactNode
}): JSX.Element {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const now = useRef({ owner, resizes })
  now.current = { owner, resizes }

  useLayoutEffect(() => {
    const space = outer.current
    const content = inner.current
    if (!space || !content || typeof ResizeObserver === 'undefined') return
    let last: { height: number; width: number; owner: string | undefined } | undefined
    let running: Animation | undefined
    const observer = new ResizeObserver(() => {
      const next = {
        height: content.offsetHeight,
        width: content.offsetWidth,
        owner: now.current.owner,
      }
      const from = last
      last = next
      if (!from || from.owner !== next.owner || from.width !== next.width) return
      if (from.height === next.height) return
      if (!now.current.resizes && from.height !== 0 && next.height !== 0) return
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      // A change during the movement goes on from where the space is now.
      const at = running?.playState === 'running' ? space.offsetHeight : from.height
      running?.cancel()
      running = space.animate(
        [
          { height: `${at}px`, overflow: 'clip' },
          { height: `${next.height}px`, overflow: 'clip' },
        ],
        { duration: MOTION_STRUCTURE_MS, easing: EASE_OUT_CSS },
      )
    })
    observer.observe(content)
    return () => {
      observer.disconnect()
      running?.cancel()
    }
  }, [])

  return (
    <div ref={outer}>
      {/* Its own block, so a margin inside counts as part of the height. */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  )
}
