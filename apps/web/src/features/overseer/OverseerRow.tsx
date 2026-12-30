/** THE OVERSEER'S ROW IN THE SIDEBAR (POD-165): a place, not a task. No number and no count. It says
 *  that away mode is on, and for now that something is blocked on the person (`overseerBlocked`). */
import { useUi, useUiValue } from '@podium/client-core/react'
import { overseerBlocked, overseerStatus } from '@podium/client-graph/overseer-screen'
import type { JSX } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import { OverseerIcon } from './OverseerIcon'

export function OverseerRow(): JSX.Element {
  const ui = useUi()
  const current = useUiValue('view') === 'overseer'
  const status = useWorklistPoolProjection(overseerStatus, null)
  const blocked = useWorklistPoolProjection(overseerBlocked, false)
  return (
    <OverseerRowView
      current={current}
      needsYou={blocked}
      status={status}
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
