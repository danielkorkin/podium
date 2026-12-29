/**
 * NO FRAMED PAGE READS WHAT THE PERSON TYPES IN PODIUM (POD-111).
 *
 * A page with scripts in a frame can call `focus()` on a timer and gets every key after that, also
 * from a hidden tab. Nothing a browser offers stops it: not `inert`, not `display: none`, not a
 * modal dialog, not the permissions policy. Measured with 43 keys, guard off and on:
 *
 * - Chromium 153: 41 to 43 reach the page, then 0. Artifacts (`srcdoc`, no origin) are the same.
 * - WebKit 27.2: 42 once the person has been in the page, none before that; then 0.
 *
 * So a frame is taken away, in two cases:
 *
 * - It takes the keyboard while the person types in Podium. A click of theirs must not look like
 *   that, and a click in a frame is invisible out here. So a layer of Podium's covers the frame
 *   while they type, and their click lands on it ({@link FrameWatch.enter}).
 * - The person is in a password field. Then no frame is there to begin with.
 */
import { action, observable } from 'mobx'

/** How often the guard looks for what no event told it. */
const LOOK_MS = 100

const NOT_TYPED_IN = /^(?:button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/
const passwordField = (element: Element): boolean =>
  element.matches('input') && (element as HTMLInputElement).type === 'password'

/** Do keys pressed here say something, rather than press a button? The terminal is a textarea. */
function typedIn(element: Element): boolean {
  if (element.matches('input')) return !NOT_TYPED_IN.test((element as HTMLInputElement).type)
  return element.matches(
    // `application`: the remote desktop, which gets every key.
    'textarea, [contenteditable]:not([contenteditable="false"]), [contenteditable]:not([contenteditable="false"]) *, [role="application"]',
  )
}

/** One place in Podium that shows a framed page. */
export class FrameWatch {
  /** It took the keyboard and is gone until the person asks for it. */
  @observable accessor taken = false

  constructor(
    private readonly guard: FrameGuard,
    /**
     * The frame. It must stand in an element of its own that React removes with it: the guard
     * takes the frame out at once, and React then removes that element.
     */
    readonly frame: () => HTMLIFrameElement | null,
  ) {}

  /** The person clicked on the layer over the frame. */
  enter(): void {
    this.guard.stoppedTyping()
    this.frame()?.focus()
  }

  /** The person wants the page back. */
  @action show(): void {
    this.guard.stoppedTyping()
    this.taken = false
  }
}

export class FrameGuard {
  /** The keys go to a field of Podium's, or did until a page took them. */
  @observable accessor typing = false
  /** That field is a password's. */
  @observable accessor secret = false
  private field: HTMLElement | undefined
  // side-state: identity: which frames to look at when focus moves; no derivation reads it
  private readonly watches = new Set<FrameWatch>()
  private timer: ReturnType<typeof setInterval> | undefined
  private nowhere = 0

  /** Guard this frame until the returned function is called. */
  watch(watch: FrameWatch): () => void {
    if (this.watches.size === 0) this.start()
    this.watches.add(watch)
    return () => {
      if (this.watches.delete(watch) && this.watches.size === 0) this.stop()
    }
  }

  @action stoppedTyping(): void {
    this.typing = false
    this.secret = false
    this.field = undefined
    clearInterval(this.timer)
    this.timer = undefined
  }

  private start(): void {
    document.addEventListener('focusin', this.focused, true)
    window.addEventListener('blur', this.look)
    if (document.activeElement) this.moved(document.activeElement)
  }

  private stop(): void {
    document.removeEventListener('focusin', this.focused, true)
    window.removeEventListener('blur', this.look)
    this.stoppedTyping()
  }

  private readonly focused = (event: Event): void => {
    if (event.target instanceof Element) this.moved(event.target)
  }

  // A field that merely lost the keyboard still counts: that is what a page taking it looks like.
  @action private moved(to: Element): void {
    if (to.matches('iframe')) {
      this.look()
      return
    }
    if (!typedIn(to)) {
      this.stoppedTyping()
      return
    }
    this.field = to as HTMLElement
    this.nowhere = 0
    this.typing = true
    this.secret = passwordField(to)
    this.timer ??= setInterval(this.look, LOOK_MS)
  }

  private readonly look = (): void => {
    if (!this.typing) return
    const { activeElement } = document
    for (const watch of this.watches) {
      if (!activeElement?.matches('iframe') || watch.frame() !== activeElement) continue
      this.takeAway(watch, activeElement)
      return
    }
    // The field closed, or the person clicked beside it: nothing is typed any more.
    this.nowhere =
      document.hasFocus() && (!activeElement || activeElement === document.body)
        ? this.nowhere + 1
        : 0
    if (this.nowhere > 2) this.stoppedTyping()
  }

  @action private takeAway(watch: FrameWatch, frame: Element): void {
    const { field } = this
    const here = document.hasFocus()
    // Now, not at React's next render: every key until then would go to the page.
    frame.remove()
    watch.taken = true
    const giveBack = (): void => {
      const { activeElement } = document
      if (!field?.isConnected || this.field !== field) return
      if (activeElement && activeElement !== document.body && activeElement !== field) return
      if (here) window.focus()
      field.blur()
      field.focus({ preventScroll: true })
    }
    // At once, so that no key is lost. But WebKit tells of the blur while it is still moving the
    // keyboard, and gives the field no keys when it got the keyboard then. So again in a microtask:
    // that is after the move and before the next key, which a timer is not (POD-140). The timer is
    // for a blur that no script caused: there the microtask, too, may run during the move.
    giveBack()
    queueMicrotask(giveBack)
    setTimeout(giveBack)
  }
}

export const frameGuard = new FrameGuard()
