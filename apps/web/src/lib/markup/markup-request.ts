import { resolveImageSink } from '@/lib/quote/quote-sinks'

/**
 * OPENING THE DRAWING EDITOR (POD-10). Any image viewer calls {@link openMarkup};
 * the one `MarkupHost` in the shell shows it. The editor does not live inside the
 * viewer that opened it: an artifact published again, or an offer that clears when
 * the agent's turn moves on, closes its viewer and would take the drawing with it.
 */
export interface MarkupRequest {
  id: number
  src: string
  label: string
  /** The chat the result goes to, or null when no prompt box was on screen. */
  target: HTMLElement | null
  /** That chat's name, when the image was opened outside it. */
  targetName?: string
  /** Takes the result instead of a chat: a comment box that shows it before it is sent. */
  receive?: (file: File) => void
}

let current: MarkupRequest | null = null
let lastId = 0
const listeners = new Set<() => void>()

function set(next: MarkupRequest | null): void {
  current = next
  for (const listener of listeners) listener()
}

/** `from` is where the image was opened: an image inside a chat goes back to that chat. */
export function openMarkup(
  image: { src: string; label: string },
  from: Node | null | ((file: File) => void),
): void {
  if (typeof from === 'function') {
    set({ id: ++lastId, src: image.src, label: image.label, target: null, receive: from })
    return
  }
  const sink = resolveImageSink(from)
  const inside = sink && from && sink.scope.contains(from)
  const name = inside ? undefined : sink?.name?.()
  set({
    id: ++lastId,
    src: image.src,
    label: image.label,
    target: sink?.scope ?? null,
    ...(name ? { targetName: name } : {}),
  })
}

export function closeMarkup(): void {
  set(null)
}

export function markupRequest(): MarkupRequest | null {
  return current
}

export function subscribeMarkup(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
