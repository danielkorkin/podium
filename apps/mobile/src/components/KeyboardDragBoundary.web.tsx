import type { ReactNode, TouchEvent } from 'react'

/**
 * react-native-web's `on-drag` closes the keyboard on EVERY scroll event, and
 * iOS scrolls a hidden field into view on the first letter typed, so typing one
 * letter closed the keyboard. Turn it off and answer the finger instead.
 */
export const DRAG_DISMISS_MODE = 'none' as const

/** Wrap a scroll view: dragging it closes the keyboard, scrolling by itself does not. */
export function KeyboardDragBoundary({ children }: { children: ReactNode }) {
  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const field = document.activeElement
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
    const target = event.target as Node
    // React also bubbles touches out of sheets portalled elsewhere in the page.
    if (!event.currentTarget.contains(target)) return
    // A drag inside the field scrolls it or moves the caret.
    if (field.contains(target)) return
    field.blur()
  }
  return (
    <div
      data-testid="keyboard-drag-boundary"
      style={{ display: 'contents' }}
      onTouchMove={onTouchMove}
    >
      {children}
    </div>
  )
}
