import type { AtOption, AtTrigger } from '../at-mention/at-mention'

/**
 * THE COMPOSER'S `/` MENU: what it lists, without where a list comes from.
 *
 * A composer hands `slashOptions` a list of SOURCES. The session's commands and skills are one
 * (`features/chat/session-commands.ts`); another kind of thing to insert is another source, and
 * the trigger, the ranking, the keyboard and the pixels stay as they are.
 */

/** One thing a source offers. */
export interface SlashEntry {
  /** Unique within its source. */
  readonly id: string
  readonly kind: AtOption['kind']
  /** What is typed to find it, without the `/`. */
  readonly name: string
  readonly description: string
  /** Where it comes from, in a few words. */
  readonly from: string
  /** What replaces the `/…` in the draft. */
  readonly insert: string
  /** For a text to go on editing: what is selected in it (see `AtOption.select`). */
  readonly select?: AtOption['select']
}

export interface SlashSource {
  readonly id: string
  readonly entries: readonly SlashEntry[]
  /** Its first answer is on the way. */
  readonly loading?: boolean
  /** Why it has none, for the person. */
  readonly error?: string | null
  /** Its heading in the menu; none for the agent's own commands. */
  readonly title?: string
  /** Offered in the middle of a message too: plain text, not a command. */
  readonly anywhere?: true
}

/** More rows than a person reads; the rest are found by typing. */
export const SLASH_ROWS = 50

/**
 * The `/…` being typed at `caret`, or null: at the start of the box or of a word. A space ends
 * it, and so does a second `/`: that is a path.
 */
export function readSlashTrigger(value: string, caret: number): AtTrigger | null {
  const match = /(?:^|\s)\/([^\s/]*)$/.exec(value.slice(0, Math.max(0, caret)))
  if (!match) return null
  const query = match[1] ?? ''
  return { at: caret - query.length - 1, query, caret }
}

/** What can be inserted at `at`: an agent reads a command only at the very start of a message. */
export const sourcesAt = (sources: readonly SlashSource[], at: number): readonly SlashSource[] =>
  at === 0 ? sources : sources.filter((source) => source.anywhere)

/** How well an entry answers `q`; null: not at all. */
function score(entry: SlashEntry, q: string): number | null {
  const name = entry.name.toLowerCase()
  if (name === q) return 100
  if (name.startsWith(q)) return 90
  // The start of a later word: `review` finds `code-review`, `ship` finds `kit:ship`.
  if (name.split(/[-_:. ]/).some((word) => word.startsWith(q))) return 70
  if (name.includes(q)) return 50
  return ` ${entry.description.toLowerCase()}`.includes(` ${q}`) ? 20 : null
}

/**
 * The rows for `query`, and how many more there are: each source's own rows together, in the
 * order of the sources, best first. `limit` is for each source, so a long one hides no other.
 * Equal evidence keeps the order of the entries, so a row holds still while a person aims at it.
 */
export function slashOptions(
  sources: readonly SlashSource[],
  query: string | null,
  limit = SLASH_ROWS,
): { readonly options: readonly AtOption[]; readonly more: number } {
  if (query === null) return { options: [], more: 0 }
  const q = query.toLowerCase()
  let more = 0
  const options = sources.flatMap((source) => {
    const found = source.entries.flatMap((entry) => {
      const points = q === '' ? 0 : score(entry, q)
      return points === null ? [] : [{ entry, points }]
    })
    found.sort((a, b) => b.points - a.points)
    more += Math.max(0, found.length - limit)
    return found.slice(0, limit).map(({ entry }) => ({
      kind: entry.kind,
      id: `${source.id}:${entry.id}`,
      label: entry.name,
      detail: entry.description,
      from: entry.from,
      insert: entry.insert,
      ...(entry.select ? { select: entry.select } : {}),
      ...(source.title ? { group: source.title } : {}),
    }))
  })
  return { options, more }
}
