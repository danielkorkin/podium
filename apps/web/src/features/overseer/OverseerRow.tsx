/** THE OVERSEER'S ROW IN THE SIDEBAR (POD-165): a place, not a task. No number and no count. It says
 *  that away mode is on. What is blocked on the person is in the shared needs-you list (`needsYou`),
 *  right below and behind the bell, and not said here a second time. */
import { useUi, useUiValue } from '@podium/client-core/react'
import { overseerStatus } from '@podium/client-graph/overseer-screen'
import type { JSX } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import { ListRow } from '@/components/ui/list-row'
import { OverseerIcon } from './OverseerIcon'

export function OverseerRow(): JSX.Element {
  const ui = useUi()
  const current = useUiValue('view') === 'overseer'
  const status = useWorklistPoolProjection(overseerStatus, null)
  return <OverseerRowView current={current} status={status} onOpen={() => ui.openOverseer()} />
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
    <div className="flex-none px-3 pt-2" data-testid="overseer-row">
      <ListRow
        leading={<OverseerIcon size={14} />}
        title="Overseer"
        trailing={status && <span className="type-secondary">{status}</span>}
        selected={current}
        onClick={onOpen}
      />
    </div>
  )
}
