/** THE OVERSEER'S ROW IN THE SIDEBAR (POD-165): a place, not a task. No number and no count. It says
 *  that away mode is on, and for now that something is blocked on the person.
 *
 *  GOING AWAY: "Needs you" here stands in for the one shared list. Once needsYou(pool)
 *  (client-graph worklist/needs-you.ts) lists the overseer's blocked items, remove it and
 *  `overseerBlocked`, or the person sees the same item twice. */
import { useUi, useUiValue } from '@podium/client-core/react'
import { awayUntilOf, overseerNeeds } from '@podium/client-graph/overseer-screen'
import { myPreferences } from '@podium/client-graph/per-user-records'
import type { MobxPool } from '@podium/client-graph/pool'
import type { JSX } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import { useMyAwayMode } from '@/lib/my-preferences'
import { OverseerIcon } from './OverseerIcon'
import { overseerClock } from './overseer-time'

const NONE_LISTED: ReadonlySet<string> = new Set()
/** Only while away: nobody present loads the runs for a row. */
export function overseerBlocked(pool: MobxPool): boolean {
  const mine = myPreferences(pool)
  return mine?.away.enabled === true && overseerNeeds(pool, mine.id, NONE_LISTED).length > 0
}

export function OverseerRow(): JSX.Element {
  const ui = useUi()
  const current = useUiValue('view') === 'overseer'
  const away = useMyAwayMode()
  const until = useWorklistPoolProjection(awayUntilOf, undefined)
  const blocked = useWorklistPoolProjection(overseerBlocked, false)
  return (
    <OverseerRowView
      current={current}
      needsYou={blocked}
      status={away ? (until ? `Away until ${overseerClock(until)}` : 'Away') : null}
      onOpen={() => ui.openOverseer()}
    />
  )
}

export function OverseerRowView({
  current,
  needsYou = false,
  status,
  onOpen,
}: {
  current: boolean
  /** In place of the status. */
  needsYou?: boolean
  status: string | null
  onOpen: () => void
}): JSX.Element {
  return (
    <div className="flex-none px-3 pt-2">
      <button
        type="button"
        data-pressable
        data-testid="overseer-row"
        className="overseer-side-row"
        aria-current={current ? 'page' : undefined}
        onClick={onOpen}
      >
        <OverseerIcon size={15} className="flex-none text-text-dim" />
        <span className="min-w-0 flex-1 truncate text-left">Overseer</span>
        {needsYou ? (
          <span className="overseer-side-status" data-needs-you>
            Needs you
          </span>
        ) : (
          status && <span className="overseer-side-status">{status}</span>
        )}
      </button>
    </div>
  )
}
