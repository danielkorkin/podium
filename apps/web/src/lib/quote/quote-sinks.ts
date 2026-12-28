/**
 * ADD TO CHAT: WHERE A QUOTE CAN GO (POD-2057).
 *
 * Every mounted chat composer registers one sink. The selection layer asks this
 * module for a target only at the moment a selection settles, so nothing here
 * runs per keystroke or per frame.
 *
 * A sink counts only while its composer is on screen. Warm deck panels stay
 * mounted under `display:none`, which leaves them with no client rects, so they
 * drop out of every lookup without a visibility flag to keep in sync.
 *
 * The same registry says where a drawn-on image goes (POD-10): a sink with
 * `attach` takes files, one with `add` takes quotes.
 */

/** One selected passage on its way into a prompt. `source` says where it came
 *  from in words the agent can act on: a file path with lines, or which message. */
export interface QuoteInput {
  text: string
  source: string
}

export interface Quote extends QuoteInput {
  id: string
  /** The token that stands for it in the prompt text (`quote-tokens.ts`). */
  label: string
}

export interface ComposerSink {
  /** The whole chat surface. A selection inside it goes to this sink's composer. */
  scope: HTMLElement
  /** The composer box itself: what must be visible for this sink to count. */
  composer: HTMLElement
  /** `focus: false` keeps focus where it is (a modal reader over the chat). */
  add?: (quote: QuoteInput, focus?: boolean) => void
  /** Attach files to the prompt. Absent while the box takes none (a mail reply). */
  attach?: (files: File[]) => void
  /** What the person calls this chat, for naming it from outside. */
  name?: () => string | undefined
}

export type QuoteSink = ComposerSink & Required<Pick<ComposerSink, 'add'>>
export type ImageSink = ComposerSink & Required<Pick<ComposerSink, 'attach'>>

const sinks = new Set<ComposerSink>()
const focusedAt = new WeakMap<ComposerSink, number>()
let focusTick = 0

export function registerQuoteSink(sink: ComposerSink): () => void {
  sinks.add(sink)
  return () => {
    sinks.delete(sink)
  }
}

/** The composer took focus: it becomes the default target for selections made
 *  outside any chat (a file beside it, say). */
export function markQuoteSinkFocused(sink: ComposerSink): void {
  focusedAt.set(sink, ++focusTick)
}

function visible(el: HTMLElement): boolean {
  return el.isConnected && el.getClientRects().length > 0
}

function resolve<S extends ComposerSink>(
  from: Node | null,
  accepts: (sink: ComposerSink) => sink is S,
): S | null {
  let best: S | null = null
  let bestAt = -1
  for (const sink of sinks) {
    if (!visible(sink.composer)) continue
    // Never another chat: what came from this one would reach the wrong agent.
    if (from && sink.scope.contains(from)) return accepts(sink) ? sink : null
    if (!accepts(sink)) continue
    const at = focusedAt.get(sink) ?? 0
    if (at > bestAt) {
      best = sink
      bestAt = at
    }
  }
  return best
}

/**
 * The composer a selection at `from` should land in, or null when no prompt box
 * is on screen. A selection inside a chat goes to that chat; anywhere else, to
 * the visible composer focused most recently.
 */
export function resolveQuoteSink(from: Node): QuoteSink | null {
  return resolve(from, (sink): sink is QuoteSink => sink.add !== undefined)
}

/** An image is attached without a selection to point at, so the box must be in
 *  view, not only laid out. */
function inView(el: HTMLElement): boolean {
  if (!visible(el) || el.checkVisibility?.({ visibilityProperty: true }) === false) return false
  const box = el.getBoundingClientRect()
  return (
    box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth
  )
}

/** The composer an image at `from` should be attached to, by the same rule. */
export function resolveImageSink(from: Node | null): ImageSink | null {
  return resolve(
    from,
    (sink): sink is ImageSink => sink.attach !== undefined && inView(sink.composer),
  )
}

/** The composer of this one chat, if it still takes files. */
export function imageSinkOf(scope: HTMLElement): ImageSink | null {
  for (const sink of sinks) {
    if (sink.scope === scope && sink.attach && inView(sink.composer)) return sink as ImageSink
  }
  return null
}
