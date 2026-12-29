/** The way to a task's checkpoints (POD-17), for a task with a worktree. */
import { asMachineId } from '@podium/model/browser'
import type { JSX } from 'react'
import { Suspense, useState } from 'react'
import type { IssueViewModel } from '@/app/store'
import { Button } from '@/components/ui/button'
import { LazyCheckpointsDialog } from '@/features/git/lazy-checkpoints-dialog'
import { SectionHeading } from './chrome'
import { issueObserver as observer } from './issue-observer'

export const IssueCheckpoints = observer(function IssueCheckpoints({
  issue,
}: {
  issue: IssueViewModel
}): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const { worktreePath, machineId } = issue
  if (!worktreePath || issue.deletedAt) return null
  return (
    <section className="mb-9" data-testid="issue-checkpoints" aria-label="Checkpoints">
      <SectionHeading>Checkpoints</SectionHeading>
      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
        <span className="min-w-0 flex-1 text-muted-foreground">
          The files as they were at each agent turn, to look at or restore.
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          Show checkpoints
        </Button>
      </div>
      {open && (
        <Suspense fallback={null}>
          <LazyCheckpointsDialog
            cwd={worktreePath}
            machineId={machineId ? asMachineId(machineId) : undefined}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </section>
  )
})
