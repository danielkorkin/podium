/** THE OVERSEER'S ROW IN THE SIDEBAR (POD-165): a place, not a task. No number, no count, no gold:
 *  what needs the person is in the needs-you list. It says only that away mode is on. */
import { useUi, useUiValue } from '@podium/client-core/react'
import { awayUntilOf } from '@podium/client-graph/overseer-screen'
import type { JSX } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import { useMyAwayMode } from '@/lib/my-preferences'
import { OverseerIcon } from './OverseerIcon'
import { overseerClock } from './overseer-time'

export function OverseerRow(): JSX.Element {
  const ui = useUi()
  const current = useUiValue('view') === 'overseer'
  const away = useMyAwayMode()
  const until = useWorklistPoolProjection(awayUntilOf, undefined)
  return (
    <OverseerRowView
      current={current}
      status={away ? (until ? `Away until ${overseerClock(until)}` : 'Away') : null}
      onOpen={() => ui.openOverseer()}
    />
  )
}

export function OverseerRowView({
  current,
  status,
  onOpen,
}: {
  current: boolean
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
        {status && <span className="overseer-side-status">{status}</span>}
      </button>
    </div>
  )
}
