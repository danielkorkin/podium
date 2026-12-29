import { MARK_PNG } from './mark-png'

/**
 * Puts the Podium mark where a widget says `uiImage="podium-mark"`. The Babel preset has turned
 * the function into a string by now, and that string cannot reach an import of its own.
 */
export function withMark<T>(widget: T): T {
  const source = widget as unknown
  // The web and the tests run the function itself.
  if (typeof source !== 'string') return widget
  return source.replaceAll('podium-mark', MARK_PNG) as unknown as T
}
