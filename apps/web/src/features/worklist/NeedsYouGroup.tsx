import { useUi, useUiValue } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { sessionDisplayName } from '@podium/client-core/values'
import type { MobxPool } from '@podium/client-graph'
import { compareStructural, observer } from '@podium/client-graph/react'
import { type NeedsYouEntry, needsYou } from '@podium/client-graph/worklist/needs-you'
import { needsYouQuestion, needsYouTitle } from '@podium/client-graph/worklist/needs-you-question'
import { NEEDS_YOU_LABEL, needsYouCountLabel, needsYouLabel } from '@podium/model/browser'
import { type JSX, useCallback, useMemo, useState } from 'react'
import { openNeed } from '@/app/open-need'
import { Button } from '@/components/ui/button'
import { CardAge } from '@/features/issues/CardAge'
import { useRowTransitions } from '@/lib/motion'
import { NeedsYouIcon } from '@/lib/needs-you-icon'
import { cn } from '@/lib/utils'
import { heldSlots, liveSlots, type NeedSlot, newSince } from './held-needs'
import { NeedWords } from './NeedWords'

/** Rows shown before "N more". */
export const NEEDS_SHOWN = 5

/**
 * WHO WAITS ON YOU, first in the sidebar and longest wait first. The list, the
 * count and the reasons are `needsYou(pool)`; this only draws them.
 *
 * `held` is true while the pointer is over the sidebar. Then no row moves: one
 * that is resolved fades and leaves its place empty, and one that is new only
 * raises the count, until the pointer leaves or "N new" is pressed.
 */
export const NeedsYouGroup = observer(function NeedsYouGroup({
  pool,
  held,
}: {
  pool: MobxPool
  held: boolean
}): JSX.Element {
  const needs = needsYou(pool).entries
  const [slots, setSlots] = useState<readonly NeedSlot[]>(() => liveSlots(needs))
  const next = held ? heldSlots(slots, needs) : liveSlots(needs)
  // Adjusted while rendering, so a row never paints one frame in the wrong place.
  const places = compareStructural(next, slots) ? slots : next
  if (places !== slots) setSlots(places)
  const [expanded, setExpanded] = useState(false)
  const more = places.length - NEEDS_SHOWN
  const fresh = held ? newSince(places, needs) : 0
  const targets = useMemo(
    () =>
      (expanded ? places : places.slice(0, NEEDS_SHOWN)).map((slot) => ({
        key: slot.need.key,
        placement: 'needs',
        value: slot,
      })),
    [places, expanded],
  )
  const { items, settle } = useRowTransitions(targets)
  const sharedTasks = new Set(
    needs
      .filter((need, index) => needs.findIndex((other) => other.issueId === need.issueId) !== index)
      .map((need) => need.issueId),
  )
  const count = needs.length
  return (
    <section aria-label={NEEDS_YOU_LABEL} data-testid="needs-group" className="flex-none px-2 pb-2">
      <div className="flex h-7 items-center gap-1.5 px-2">
        <h2
          className={cn(
            'type-secondary font-semibold',
            count > 0 ? 'text-foreground' : 'font-normal text-muted-foreground',
          )}
          aria-live="polite"
        >
          {count > 0 ? (
            <>
              <span className="sr-only">{needsYouCountLabel(count)}</span>
              <span aria-hidden="true">
                {NEEDS_YOU_LABEL}{' '}
                <span data-testid="needs-group-count" className="text-attention tabular-nums">
                  {count}
                </span>
              </span>
            </>
          ) : (
            'Nothing needs you.'
          )}
        </h2>
        {fresh > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="ml-auto text-muted-foreground"
            data-testid="needs-group-new"
            onClick={() => setSlots(liveSlots(needs))}
          >
            {fresh} new
          </Button>
        ) : (
          count > 1 && <span className="ml-auto type-micro text-text-dim">longest wait first</span>
        )}
      </div>
      {items.length > 0 && (
        <ul
          className={cn(
            'm-0 list-none p-0',
            expanded && 'max-h-[45vh] overflow-y-auto overscroll-contain',
          )}
        >
          {items.map((item) => (
            <li
              key={item.key}
              className={cn('need-slot', item.phase === 'entering' && 'row-arrive')}
              data-phase={item.phase}
              onAnimationEnd={(event) => {
                if (event.animationName === 'podium-arrive-wash') settle(item.key, item.placement)
              }}
            >
              <NeedRow
                pool={pool}
                need={item.value.need}
                gone={item.value.gone || item.phase === 'exiting'}
                named={sharedTasks.has(item.value.need.issueId)}
              />
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="ml-[26px] text-muted-foreground"
          aria-expanded={expanded}
          data-testid="needs-group-more"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer' : `${more} more`}
        </Button>
      )}
    </section>
  )
})

const NeedRow = observer(function NeedRow({
  pool,
  need,
  gone,
  named,
}: {
  pool: MobxPool
  need: NeedsYouEntry
  /** Resolved: the place stays, with nothing in it to press. */
  gone: boolean
  /** Two agents wait on one task, so the title alone does not tell them apart. */
  named: boolean
}): JSX.Element {
  const ui = useUi()
  const openAgent = useUiValue('paneA')
  const openTask = useUiValue('selectedIssueId')
  const taskPage = useUiValue('openIssueId')
  const view = useUiValue('view')
  const overseerItem = useUiValue('overseerEntryId')
  const open = useCallback(() => openNeed(need, ui), [need, ui])
  const title = needsYouTitle(pool, need)
  const agent =
    named && need.sessionId !== null
      ? sessionDisplayName(pool.sessionObject(need.sessionId) as unknown as SessionView)
      : null
  const question = needsYouQuestion(pool, need)
  // What is on screen: the Overseer's item on its page and the open task on the Tasks page,
  // not the agent left behind in Work.
  const here =
    view === 'overseer' || need.overseerEntryId !== undefined
      ? view === 'overseer' && overseerItem === need.overseerEntryId
      : view === 'issues'
        ? taskPage === need.issueId
        : need.sessionId === null
          ? openTask === need.issueId
          : openAgent === need.sessionId
  return (
    <button
      type="button"
      data-pressable
      data-testid="needs-row"
      data-need={need.key}
      data-gone={gone || undefined}
      disabled={gone}
      aria-hidden={gone || undefined}
      aria-current={here && !gone ? 'true' : undefined}
      title={`${title}\n${needsYouLabel(need.reason)}${question ? `: ${question}` : ''}`}
      className="need-row"
      onClick={open}
    >
      <NeedsYouIcon reason={need.reason} size={16} className="mt-px" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate type-primary font-medium text-foreground">
            {agent ? `${agent} · ${title}` : title}
          </span>
          {need.sinceMs > 0 && (
            <span className="flex-none type-micro text-text-dim tabular-nums">
              <CardAge stamp={new Date(need.sinceMs).toISOString()} />
            </span>
          )}
        </span>
        <span className="truncate type-secondary text-muted-foreground">
          <NeedWords reason={need.reason} question={question} />
        </span>
      </span>
    </button>
  )
})
