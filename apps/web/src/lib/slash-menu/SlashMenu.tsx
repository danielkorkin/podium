import type { JSX, KeyboardEvent, RefObject } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AtMentionMenu } from '../at-mention/AtMentionMenu'
import { type AtMention, type AtTriggerState, useAtMenu } from '../at-mention/useAtMention'
import { type SlashSource, slashOptions, sourcesAt } from './slash-sources'

/** The `/` menu's state: the `@` menu's own keyboard and insertion over {@link SlashSource}s. */
export interface SlashMention extends AtMention {
  /** Rows that match but are not listed. */
  readonly more: number
  /** Said in place of rows while a bare `/` has none. */
  readonly status: string | null
  /** What is missing beside the rows shown, and why. */
  readonly trouble: string | null
}

export function useSlashMenu({
  trigger,
  sources,
  ...field
}: {
  trigger: AtTriggerState
  taRef: RefObject<HTMLTextAreaElement | null>
  value: string
  onChange: (next: string) => void
  sources: readonly SlashSource[]
}): SlashMention {
  const opening = trigger.trigger?.at ?? null
  const offered = useMemo(() => sourcesAt(sources, opening ?? 0), [sources, opening])
  const loading = offered.some((source) => source.loading)
  const late = useLateSources(opening, offered, loading)
  const { options, more, held } = useMemo(() => {
    if (loading && late === null) return { options: [], more: 0, held: false }
    // Rows shown without a late source stay without it, so none moves when it answers.
    const settled = offered.filter((source) => !late?.has(source.id))
    const shown = slashOptions(settled, trigger.query)
    if (shown.options.length > 0) return { ...shown, held: settled.length < offered.length }
    const answered = offered.filter((source) => !source.loading)
    return { ...slashOptions(answered, trigger.query), held: false }
  }, [loading, late, offered, trigger.query])
  const menu = useAtMenu({ trigger, options, ...field })
  // Sending empties the box without an input event: close, and forget an Escape.
  const { sync } = trigger
  const empty = field.value === ''
  useEffect(() => {
    if (empty) sync()
  }, [empty, sync])
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    // The command is typed out already: Enter is the composer's, which sends it.
    if (event.key === 'Enter' && menu.open) {
      const at = trigger.trigger
      const typed = at && event.currentTarget.value.slice(at.at)
      if (typed === options[menu.activeIndex]?.insert) return false
    }
    return menu.onKeyDown(event)
  }
  const waiting = trigger.query !== null && options.length === 0
  const error = trigger.query === '' ? offered.find((source) => source.error)?.error : undefined
  const trouble =
    error ?? (!held ? null : loading ? 'Commands are still loading' : 'Type / again for commands')
  const status = !waiting ? null : loading ? 'Loading commands…' : trouble
  return { ...menu, onKeyDown, more, status, trouble }
}

/** How long the rows wait for a source that has not answered. A machine may take 20 seconds. */
export const SLASH_WAIT_MS = 1_000

/** The sources that had not answered when this opening of the menu stopped waiting for them. They
 *  stay out until it is opened again. Null while nothing is late. */
function useLateSources(
  opening: number | null,
  sources: readonly SlashSource[],
  loading: boolean,
): ReadonlySet<string> | null {
  const [late, setLate] = useState<ReadonlySet<string> | null>(null)
  const latest = useRef(sources)
  latest.current = sources
  // biome-ignore lint/correctness/useExhaustiveDependencies: each opening starts over
  useEffect(() => setLate(null), [opening])
  useEffect(() => {
    if (opening === null || !loading || late !== null) return
    const timer = setTimeout(
      () => setLate(new Set(latest.current.filter((s) => s.loading).map((s) => s.id))),
      SLASH_WAIT_MS,
    )
    return () => clearTimeout(timer)
  }, [opening, loading, late])
  return late
}

export function SlashMenu({ menu }: { menu: SlashMention }): JSX.Element | null {
  if (menu.status !== null)
    return (
      <div
        role="status"
        data-testid="slash-menu-status"
        className="absolute right-0 bottom-[calc(100%+10px)] left-0 z-30 max-w-[520px] rounded-md border border-input bg-muted px-2.5 py-[7px] font-sans text-xs text-muted-foreground shadow-[0_-8px_24px_var(--carve-popover-far)]"
      >
        {menu.status}
      </div>
    )
  return (
    <AtMentionMenu
      mention={menu}
      label="Commands, skills and saved prompts"
      hint={`${menu.trouble ? `${menu.trouble} · ` : ''}${menu.more > 0 ? `${menu.more} more, type to narrow · ` : ''}↑↓ to move · ↵ to insert · esc to dismiss`}
    />
  )
}
