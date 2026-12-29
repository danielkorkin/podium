/** Layers that own the keyboard for as long as they are open, wherever the focus is. */
const OPEN_LAYER = '[role="menu"], [aria-modal="true"]'
/** Layers that own it while the focus is inside. Some non-modal cards stay open for hours. */
const FOCUSED_LAYER = `${OPEN_LAYER}, [role="dialog"], [role="alertdialog"], [role="listbox"]`
/** Where somebody may be typing by the time the layer has closed. */
const TYPING = 'input, textarea, select, iframe, [contenteditable]:not([contenteditable="false"])'
/** For the render that follows the frame a menu opens in. */
const PRESS_SETTLE_MS = 50

export interface TerminalFocus {
  /**
   * Give `terminal` the keyboard: at once, or when the open menu or dialog closes. By then a
   * field may have the focus, and it keeps it. Returns a cancel for the wait.
   */
  request(terminal: HTMLElement, take: () => void): () => void
  dispose(): void
}

/**
 * Lets a terminal that finishes loading take the keyboard without taking it from a menu or dialog
 * (POD-144). Create it before the terminal loads: our menus open one frame AFTER the press, and
 * WebKit closes a menu that loses the focus in that gap, so it has to have seen the press.
 */
export function createTerminalFocus(doc: Document): TerminalFocus {
  const waiting = new Set<() => void>()
  let press = 0
  let pressed = false

  const onPress = (): void => {
    const mine = ++press
    pressed = true
    // The first frame may run before the menu's own callback in it.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        setTimeout(() => {
          if (mine !== press) return
          pressed = false
          for (const check of [...waiting]) check()
        }, PRESS_SETTLE_MS),
      ),
    )
  }
  doc.addEventListener('mousedown', onPress, true)

  const taken = (terminal: HTMLElement): boolean => {
    if (pressed) return true
    const focused = doc.activeElement?.closest(FOCUSED_LAYER)
    if (focused && !focused.contains(terminal)) return true
    return [...doc.querySelectorAll(OPEN_LAYER)].some((layer) => !layer.contains(terminal))
  }

  return {
    request(terminal, take) {
      if (!taken(terminal)) {
        take()
        return () => {}
      }
      let frame: number | undefined
      const check = (): void => {
        // A closing menu hands the focus back to its button right after it leaves the page.
        frame ??= requestAnimationFrame(() => {
          frame = undefined
          if (!waiting.has(check) || taken(terminal)) return
          cancel()
          const holder = doc.activeElement
          if (!holder?.matches(TYPING) || terminal.contains(holder)) take()
        })
      }
      const layers = new MutationObserver(check)
      const cancel = (): void => {
        waiting.delete(check)
        layers.disconnect()
        doc.removeEventListener('focusin', check)
        doc.removeEventListener('focusout', check)
        if (frame !== undefined) cancelAnimationFrame(frame)
      }
      waiting.add(check)
      layers.observe(doc.documentElement, { childList: true, subtree: true })
      doc.addEventListener('focusin', check)
      doc.addEventListener('focusout', check)
      return cancel
    },
    dispose() {
      press += 1
      waiting.clear()
      doc.removeEventListener('mousedown', onPress, true)
    },
  }
}
