import { useCommands } from '@podium/client-core/react'
import type { WorktreeView } from '@podium/client-core/values'
import type { MobxPool } from '@podium/client-graph'
import { LOADING } from '@podium/client-graph/loading'
import { observer } from '@podium/client-graph/react'
import { asIssueId, type IssueId, issueStatusLabel, type SessionId } from '@podium/model/browser'
import { type JSX, type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { navigationIssue } from '@/features/worklist/pool-row-data'
import { NewPanelMenu } from './NewPanelMenu'
import { useWorklistPool } from './store-worklist-pool'
import type { Trpc } from './trpc'

interface Props {
  issueId: IssueId
  worktree: WorktreeView
  onOpened: (sessionId: SessionId) => void
  /** Anything else the pane can be: its agents are in the deck, or the task is over. */
  fallback: ReactNode
}

/** The task and whether its work was ever begun; null when somebody works on it,
 * from this task or one above it, when it is over, and until that is known. */
function unstaffed(pool: MobxPool, issueId: string) {
  const issue = pool.issueObject(issueId)
  try {
    return issue.finished === false &&
      issue.presentMembers.length === 0 &&
      issue.seatHolderId === null
      ? { issue, begun: issue.workBegun }
      : null
  } catch (error) {
    if (error !== LOADING) throw error
    return null
  }
}

/** The pane of an open task nobody works on: what it is, and one way to begin. */
export function TaskWithoutAgent(props: Props): JSX.Element {
  const pool = useWorklistPool()
  return pool ? <Unstaffed key={props.issueId} pool={pool} {...props} /> : <>{props.fallback}</>
}

const Unstaffed = observer(function Unstaffed({
  pool,
  issueId,
  worktree,
  onOpened,
  fallback,
}: Props & { pool: MobxPool }): JSX.Element {
  const startIssueSession = useCommands<Trpc>().sessions.startIssueSession
  const [starting, setStarting] = useState(false)
  const facts = unstaffed(pool, issueId)
  if (!facts) return <>{fallback}</>
  const { issue, begun } = facts
  const { description } = issue
  const start = async (): Promise<void> => {
    setStarting(true)
    const started = startIssueSession({
      issueId: asIssueId(issueId),
      ...(begun ? {} : { mode: 'begin' as const }),
    })
    // A start that could not be saved is told once, by the command.
    if (await started.settled) onOpened(started.sessionId)
    setStarting(false)
  }
  return (
    <div
      data-testid="task-without-agent"
      className="m-auto flex w-full max-w-[560px] flex-col items-start px-8 py-8"
    >
      <p className="type-secondary text-text-dim">
        {issueStatusLabel(navigationIssue(issue as never))} · no agent yet
      </p>
      <h2 className="mt-1 type-title font-semibold text-pretty text-text-strong">{issue.title}</h2>
      {description !== LOADING && description.trim() !== '' && (
        <p className="mt-2 line-clamp-6 max-w-[65ch] type-reading text-pretty whitespace-pre-line text-muted-foreground">
          {description.trim()}
        </p>
      )}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          pending={starting}
          pendingLabel="Starting…"
          onClick={() => void start()}
        >
          Start an agent
        </Button>
        <NewPanelMenu
          worktree={worktree}
          issueId={issueId}
          onOpened={onOpened}
          trigger={
            <Button type="button" variant="ghost" data-testid="pane-empty-new-panel">
              Another agent, a shell or a file…
            </Button>
          }
        />
      </div>
    </div>
  )
})
