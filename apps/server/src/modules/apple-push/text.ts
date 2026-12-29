/** The text a push may carry (POD-177): one short line, never a path. */

export const MAX_ALERT_TEXT = 180
export const MAX_CARD_TEXT = 80
/** What the waiting item asks, on the card. */
export const MAX_NEED_TEXT = 120

/** One line of at most `max` characters, never half of one. */
export function shortLine(text: string, max: number): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a terminal title can hold them.
  const line = text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim()
  const characters = [...line]
  return characters.length <= max ? line : `${characters.slice(0, max - 1).join('')}…`
}

/** A session's name, or "An agent": a title can be the path of its folder. */
export function sessionLabel(session: {
  readonly name?: string | null
  readonly title?: string | null
}): string {
  for (const text of [session.name, session.title]) {
    const line = text && shortLine(text, MAX_CARD_TEXT)
    if (line && !/^(?:[~.]{0,2}[\\/]|[A-Za-z]:[\\/])/.test(line)) return line
  }
  return 'An agent'
}
