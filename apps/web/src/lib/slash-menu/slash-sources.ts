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
}

export interface SlashSource {
  readonly id: string
  readonly entries: readonly SlashEntry[]
  /** Its first answer is on the way. */
  readonly loading?: boolean
  /** Why it has none, for the person. */
  readonly error?: string | null
}

/** More rows than a person reads; the rest are found by typing. */
export const SLASH_ROWS = 50

/**
 * The `/…` being typed at `caret`, or null. Only at the very start of the box, where an agent
 * reads it as a command. A space ends it, and so does a second `/`: that is a path.
 */
export function readSlashTrigger(value: string, caret: number): AtTrigger | null {
  const match = /^\/([^\s/]*)$/.exec(value.slice(0, Math.max(0, caret)))
  return match ? { at: 0, query: match[1] ?? '', caret } : null
}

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
 * The rows for `query`, best first, and how many more there are. Equal evidence keeps the order
 * of the sources and of their entries, so a row holds still while a person aims at it.
 */
export function slashOptions(
  sources: readonly SlashSource[],
  query: string | null,
  limit = SLASH_ROWS,
): { readonly options: readonly AtOption[]; readonly more: number } {
  if (query === null) return { options: [], more: 0 }
  const q = query.toLowerCase()
  const found = sources.flatMap((source) =>
    source.entries.flatMap((entry) => {
      const points = q === '' ? 0 : score(entry, q)
      return points === null ? [] : [{ source, entry, points }]
    }),
  )
  found.sort((a, b) => b.points - a.points)
  return {
    options: found.slice(0, limit).map(({ source, entry }) => ({
      kind: entry.kind,
      id: `${source.id}:${entry.id}`,
      label: entry.name,
      detail: entry.description,
      from: entry.from,
      insert: entry.insert,
    })),
    more: Math.max(0, found.length - limit),
  }
}
