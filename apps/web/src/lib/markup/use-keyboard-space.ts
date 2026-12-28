import { useEffect, useState } from 'react'

export type KeyboardSpace = { top: number; height: number }

/** A smaller difference than this is a scrollbar or rounding. */
const LEAST_COVERED = 40
/**
 * Room for the controls and a line of text. A phone on its side can have only a few
 * pixels left; Safari then shows the text itself, and the controls are back when the
 * keyboard closes.
 */
const LEAST_HEIGHT = 140

/**
 * The part of the page left above an on-screen keyboard, or null without one.
 * iOS lays the keyboard over the page, so `dvh` does not shrink for it, though
 * `innerHeight` does. Android shrinks the page itself (`interactive-widget` in
 * index.html), so this stays null there. A page magnified by pinching also shows
 * less of itself; that is not a keyboard.
 */
function keyboardSpace(): KeyboardSpace | null {
  const viewport = window.visualViewport
  if (!viewport) return null
  const covered = document.documentElement.clientHeight - viewport.height * viewport.scale
  if (covered < LEAST_COVERED || viewport.height < LEAST_HEIGHT) return null
  return { top: viewport.offsetTop, height: viewport.height }
}

export function useKeyboardSpace(): KeyboardSpace | null {
  const [space, setSpace] = useState(keyboardSpace)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = (): void => {
      const next = keyboardSpace()
      setSpace((now) => (now?.top === next?.top && now?.height === next?.height ? now : next))
    }
    update()
    viewport.addEventListener('resize', update)
    // Safari also moves the page to show the field that is typed in.
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [])
  return space
}
