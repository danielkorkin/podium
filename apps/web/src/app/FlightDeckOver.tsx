import { useUiValue } from '@podium/client-core/react'
import type { JSX, ReactNode } from 'react'
import { useEffect, useRef } from 'react'

/**
 * The flight deck over the agent, for a window too narrow to hold both. You
 * asked for it from the strip, so it closes as soon as you are done with it: a
 * click outside, Escape, or going to another agent. The saved open or folded
 * preference is not involved.
 */
export function FlightDeckOver({
  width,
  onClose,
  children,
}: {
  width: number
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  const ref = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  // Set on the way down through React, which also sees menus opened from here
  // that are drawn elsewhere in the page.
  const pressedInside = useRef(false)
  const paneA = useUiValue('paneA')
  const openedOn = useRef(paneA)
  useEffect(() => {
    if (openedOn.current !== paneA) close.current()
  }, [paneA])
  useEffect(() => {
    const before = document.activeElement
    ref.current?.focus({ preventScroll: true })
    const onPress = (): void => {
      if (!pressedInside.current) close.current()
      pressedInside.current = false
    }
    window.addEventListener('pointerdown', onPress)
    return () => {
      window.removeEventListener('pointerdown', onPress)
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label="Flight deck"
      className="flight-deck-over"
      style={{ width }}
      onPointerDownCapture={() => {
        pressedInside.current = true
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        if (!event.currentTarget.contains(event.target as Node)) return
        event.stopPropagation()
        onClose()
      }}
    >
      {children}
    </section>
  )
}
