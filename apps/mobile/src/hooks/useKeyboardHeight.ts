import { useEffect, useRef, useState } from 'react'
import { Keyboard, type KeyboardEvent, Platform, useWindowDimensions } from 'react-native'

/**
 * The keyboard's current overlap with the window bottom, in pt — 0 when hidden.
 * The app's ONE answer to "how much of the bottom edge is the keyboard": bottom
 * sheets lift by it, and so does every screen that pins a composer.
 *
 * WHY NOT `KeyboardAvoidingView` (2026-08-29). The stock view computes its own
 * overlap from an `onLayout` frame in PARENT coordinates against a keyboard
 * frame in WINDOW coordinates, so any chrome above it (a header, the safe area)
 * has to be handed back through `keyboardVerticalOffset` — and measuring that
 * offset from a view the avoider itself moves is a feedback loop. It came apart
 * exactly where a phone spends its time: switch away with the keyboard up, come
 * back, and the view collapsed to a sliver with the composer stranded at the top
 * of a black screen (reproduced on the 26.3 simulator, from the operator's own
 * screenshot). The keyboard frame is absolute and arrives with every change;
 * reading it directly has no initial-frame state to get wrong and no loop.
 *
 * THE CALLER'S BOTTOM EDGE IS ASSUMED TO BE THE WINDOW'S. That holds for a
 * full-height screen — including a tab screen, whose bar floats over the content
 * — and it is the only shape this is used in. A view inset from the bottom by
 * real chrome would need that chrome subtracted.
 *
 * iOS uses `keyboardWillChangeFrame` so the lift starts with the keyboard's own
 * animation rather than after it; Android only reports did-show/did-hide, and
 * its window is resized by the system anyway, so callers there generally want 0.
 * On web the visual-viewport root already sizes every screen to the space above
 * the keyboard (see useKeyboardLift). A modal is portalled outside that root and
 * fills the layout viewport, which iOS leaves behind the keyboard, so it needs
 * the overlap measured from the visual viewport.
 *
 * React Native converts iOS endCoordinates to window coordinates. Keep that
 * frame and derive its overlap with the current window so rotation and resizing
 * work regardless of which notification arrives first.
 */
export function keyboardOverlap(
  windowHeight: number,
  event: Pick<KeyboardEvent, 'endCoordinates'>,
): number {
  const { screenY, height } = event.endCoordinates
  // A dismissed keyboard reports a frame parked at (or below) the window
  // bottom; overlap is what actually intrudes.
  return Math.max(0, Math.min(height, windowHeight - screenY))
}

/** Below this, a shrink is WebKit's viewport leak, not a keyboard [POD-392]. */
const WEB_KEYBOARD_MIN = 140

/** What the keyboard hides of the layout viewport, which modals fill on web. */
export function webKeyboardOverlap(
  layoutHeight: number,
  visual: Pick<VisualViewport, 'height' | 'offsetTop' | 'scale'>,
): number {
  // Pinch zoom shrinks the visual viewport too; undo it before comparing.
  const hidden = layoutHeight - visual.height * visual.scale
  if (hidden < WEB_KEYBOARD_MIN) return 0
  return Math.max(0, Math.round(hidden - visual.offsetTop))
}

export function readWebOverlap(): number {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.visualViewport) return 0
  // Not innerHeight: as the keyboard opens, iOS reports the visual height there
  // and corrects it later without another event.
  return webKeyboardOverlap(document.documentElement.clientHeight, window.visualViewport)
}

/**
 * How far a pinned surface must rise to clear the keyboard: the overlap on iOS,
 * and nothing anywhere else. Android's window is resized by the system and web's
 * visual viewport does the same job, so lifting there would double-count.
 */
export function useKeyboardLift(beforeChange?: (event: KeyboardEvent) => void): number {
  const height = useKeyboardHeight(beforeChange)
  return Platform.OS === 'ios' ? height : 0
}

/** Optional notification timing for a caller that animates its own layout. */
export function useKeyboardHeight(beforeChange?: (event: KeyboardEvent) => void): number {
  const { height: windowHeight } = useWindowDimensions()
  const [endCoordinates, setEndCoordinates] = useState<KeyboardEvent['endCoordinates'] | undefined>(
    () => (Platform.OS === 'web' ? undefined : Keyboard.metrics?.()),
  )
  const [webHeight, setWebHeight] = useState(readWebOverlap)
  const height =
    Platform.OS === 'web'
      ? webHeight
      : endCoordinates
        ? keyboardOverlap(windowHeight, { endCoordinates })
        : 0
  const heightRef = useRef(height)
  heightRef.current = height
  const windowHeightRef = useRef(windowHeight)
  windowHeightRef.current = windowHeight
  const beforeChangeRef = useRef(beforeChange)
  beforeChangeRef.current = beforeChange
  useEffect(() => {
    if (Platform.OS === 'web') {
      const viewport = typeof window === 'undefined' ? null : window.visualViewport
      if (!viewport) return
      const read = () => setWebHeight(readWebOverlap())
      read()
      viewport.addEventListener('resize', read)
      viewport.addEventListener('scroll', read)
      return () => {
        viewport.removeEventListener('resize', read)
        viewport.removeEventListener('scroll', read)
      }
    }
    const prepareChange = (nextHeight: number, event: KeyboardEvent) => {
      if (heightRef.current === nextHeight) return
      // Schedule the caller's native animation before React changes its inset.
      beforeChangeRef.current?.(event)
      heightRef.current = nextHeight
    }
    const onFrame = (event: KeyboardEvent) => {
      prepareChange(keyboardOverlap(windowHeightRef.current, event), event)
      setEndCoordinates(event.endCoordinates)
    }
    const onHide = (event: KeyboardEvent) => {
      prepareChange(0, event)
      setEndCoordinates(undefined)
    }
    const subs =
      Platform.OS === 'ios'
        ? [
            Keyboard.addListener('keyboardWillChangeFrame', onFrame),
            Keyboard.addListener('keyboardDidShow', onFrame),
            Keyboard.addListener('keyboardWillHide', onFrame),
            Keyboard.addListener('keyboardDidHide', onHide),
          ]
        : [
            Keyboard.addListener('keyboardDidShow', onFrame),
            Keyboard.addListener('keyboardDidHide', onHide),
          ]
    return () => {
      for (const sub of subs) sub.remove()
    }
  }, [])
  return height
}
