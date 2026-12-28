import type { JSX, KeyboardEvent, RefObject } from 'react'
import { useEffect, useMemo } from 'react'
import { AtMentionMenu } from '../at-mention/AtMentionMenu'
import { type AtMention, type AtTriggerState, useAtMenu } from '../at-mention/useAtMention'
import { type SlashSource, slashOptions, sourcesAt } from './slash-sources'

/** The `/` menu's state: the `@` menu's own keyboard and insertion over {@link SlashSource}s. */
export interface SlashMention extends AtMention {
  /** Rows that match but are not listed. */
  readonly more: number
  /** Said in place of rows while a bare `/` has none. */
  readonly status: string | null
  /** Why a source has no rows, beside the rows of another. */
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
  const at = trigger.trigger?.at ?? 0
  const offered = useMemo(() => sourcesAt(sources, at), [sources, at])
  // Rows wait for every source's first answer: a late one would push them down under the pointer.
  const loading = offered.some((source) => source.loading)
  const { options, more } = useMemo(
    () => slashOptions(loading ? [] : offered, trigger.query),
    [loading, offered, trigger.query],
  )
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
  const trouble =
    trigger.query === '' ? (offered.find((source) => source.error)?.error ?? null) : null
  const status = !waiting ? null : loading ? 'Loading commands…' : trouble
  return { ...menu, onKeyDown, more, status, trouble }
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
