/** A `{{named place}}` in a saved prompt: letters, digits, spaces, `-` and `_`. */
const PLACEHOLDER = /\{\{ ?[\p{L}\p{N}](?:[\p{L}\p{N} _-]{0,58}[\p{L}\p{N}])? ?\}\}/gu

export interface TextRange {
  readonly start: number
  readonly end: number
}

/** The places left to fill in, in the order they stand. */
export function placeholdersIn(text: string): readonly TextRange[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }))
}

/** Their names, each once, for a list of prompts. */
export function placeholderNames(text: string): readonly string[] {
  return [
    ...new Set(placeholdersIn(text).map(({ start, end }) => text.slice(start + 2, end - 2).trim())),
  ]
}

/**
 * The place Tab goes to from a selection, or Shift+Tab with `back`; null: none that way, and the
 * key keeps its own meaning. It never wraps round, so Tab always leaves the box in the end.
 */
export function nextPlaceholder(
  text: string,
  selection: TextRange,
  back = false,
): TextRange | null {
  const places = placeholdersIn(text)
  return (
    (back
      ? places.findLast((place) => place.end <= selection.start)
      : places.find((place) => place.start >= selection.end)) ?? null
  )
}
