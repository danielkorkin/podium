import { useEffect, useState } from 'react'

/** Where focus was before the panel that is open now, for one that opens out of it. */
let held: HTMLElement | null = null

function origin(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return held
  // Settings opened from the palette goes back to where the palette was opened.
  return held && active.closest('[role="dialog"]') ? held : active
}

/**
 * Gives focus back to where it was when this component goes away. Call it in a
 * panel that is mounted only while it is open. It reads the place while rendering,
 * before a field inside takes focus, and leaves focus alone if something else has it.
 */
export function useReturnFocus(): void {
  const [from] = useState(origin)
  useEffect(() => {
    held = from
    return () => {
      if (held === from) held = null
      const active = document.activeElement
      if (active && active !== document.body) return
      if (from?.isConnected) from.focus({ preventScroll: true })
    }
  }, [from])
}
