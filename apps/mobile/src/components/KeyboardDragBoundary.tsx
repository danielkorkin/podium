import type { ReactNode } from 'react'

/** The scroll view's own `on-drag` mode, which native implements correctly. */
export const DRAG_DISMISS_MODE = 'on-drag' as const

/** Web closes the keyboard here instead; see the `.web` sibling. */
export function KeyboardDragBoundary({ children }: { children: ReactNode }) {
  return children
}
