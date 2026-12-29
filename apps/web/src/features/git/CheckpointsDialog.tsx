/**
 * THE CHECKPOINTS OF A TASK OR A SESSION, FOR EVERYBODY. The Git panel shows the same section, but
 * it is a Labs feature; this opens from the task's page and the session's menu on every install.
 */
import { observer } from '@podium/client-graph/react'
import type { MachineId } from '@podium/model/browser'
import type { JSX } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useClock } from '@/lib/clock-hooks'
import { CheckpointsSection, RestoreDialog } from './CheckpointsSection'
import { useCheckpointsView } from './use-checkpoints-view'

const nothing = (): void => {}

export const CheckpointsDialog = observer(function CheckpointsDialog({
  cwd,
  machineId,
  onClose,
}: {
  cwd: string
  machineId: MachineId | undefined
  onClose: () => void
}): JSX.Element {
  const view = useCheckpointsView(cwd, machineId, nothing)
  const now = useClock(60_000)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        data-testid="checkpoints-dialog"
      >
        <DialogTitle className="sr-only">Checkpoints</DialogTitle>
        <DialogDescription
          className="truncate border-b border-border py-2.5 pr-12 pl-3 font-mono text-[11px]"
          title={cwd}
        >
          {cwd}
        </DialogDescription>
        <div className="min-h-0 overflow-y-auto">
          <CheckpointsSection view={view} now={now} />
        </div>
        <RestoreDialog view={view} />
      </DialogContent>
    </Dialog>
  )
})
