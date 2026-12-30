import { type CSSProperties, type ReactNode, useEffect } from 'react'
import { useAppViewportHeight } from '../hooks/useAppViewportHeight'
import { APP_MAX_WIDTH } from '../lib/app-width'
import { color } from '../theme/theme'

/**
 * Pin Expo web to the visual viewport (see {@link useAppViewportHeight}), and
 * hold it to a phone's column on a wide window: a tablet, a phone on its side
 * or a desktop browser that opened `/mobile` gets the same page, centred, not
 * rows stretched across the glass (POD-9238). On its side a phone's notch then
 * falls outside the column too.
 */
export function VisualViewportRoot({ children }: { children: ReactNode }) {
  const height = useAppViewportHeight()

  // iOS brings a field covered by the keyboard into view only on the first
  // letter typed. Do it as soon as the app has shrunk to the visible space.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `height` is the trigger
  useEffect(() => {
    const field = document.activeElement
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      field.scrollIntoView?.({ block: 'nearest' })
    }
  }, [height])

  const style = {
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    maxWidth: APP_MAX_WIDTH,
    marginLeft: 'auto',
    marginRight: 'auto',
    height,
    minHeight: height,
    maxHeight: height,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: color.bg,
  } satisfies CSSProperties

  return (
    <div data-mobile-visual-viewport-root style={style}>
      {children}
    </div>
  )
}
