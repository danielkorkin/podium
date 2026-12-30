/**
 * WHAT NEXT — the one block under the title: what this task needs from you, else
 * who is working on it, else the way to start it.
 *
 * WHETHER anything needs you, why and since when is `needsYou(pool)`; this only
 * lays the entries out, longest wait first, and gives each the button that
 * answers it. The first is the page's one gold button.
 *
 * The question a task is flagged with stays its own row (`NeedsHumanBanner`): it
 * carries who asked, from the server's attribution, and it is resolved here.
 */
import { useUiValue } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { LOADING } from '@podium/client-graph/loading'
import { type NeedsYouEntry, NO_NEEDS, needsYou } from '@podium/client-graph/worklist/needs-you'
import { needsYouQuestion } from '@podium/client-graph/worklist/needs-you-question'
import {
  asSessionId,
  type IssueId,
  isFinished,
  needsYouLabel,
  type SessionId,
} from '@podium/model/browser'
import { issueDisplayRef } from '@podium/protocol'
import type { JSX, ReactNode } from 'react'
import { usePoolMachines } from '@/app/header-data'
import { useOperatorFocus } from '@/app/operator-focus'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { FoldSpace, PhaseTimer } from '@/lib/motion'
import { needsYouInk } from '@/lib/needs-you-icon'
import { cn } from '@/lib/utils'
import { sessionDisplayName } from '@/lib/WorkerLabel'
import type { IssueCloseReason } from '../issue-lifecycle'
import type { IssuePageCommands } from '../issue-page-commands'
import { LaunchBox, useIssueWorkBegun } from '../LaunchBox'
import { IssueNow } from './IssueNow'
import { edgeIssue, useIssueEdgeResolver } from './issue-edges'
import { issueObserver as observer } from './issue-observer'
import { useIssuePageContext } from './issue-page-data'
import { NeedsHumanBanner } from './NeedsHumanBanner'

/** A long queue would push the task itself off the screen; the rest is counted. */
const SHOWN = 3

/** The task's own wait, when no agent holds it. */
const TASK_ASK = {
  review: 'Look over the work, then mark it done.',
  approve: 'Its branch is ready to merge.',
  decide: 'This task waits for your decision.',
  answer: 'This task waits for your answer.',
  failed: 'This task stopped on an error.',
} as const

export const IssueNext = observer(function IssueNext({
  issue,
  busy,
  mayEdit,
  commands,
  onNavigate,
  onRequestClose,
}: {
  issue: IssueViewModel
  busy: boolean
  mayEdit: boolean
  commands: IssuePageCommands
  onNavigate: (id: IssueId) => void
  onRequestClose: (reason: IssueCloseReason) => void
}): JSX.Element {
  const pool = useWorklistPool()
  const page = useIssuePageContext()
  const machines = usePoolMachines()
  const navigateToSession = useUiValue('navigateToSession')
  const openInWork = useOpenInWork(issue.id as IssueId)
  const workBegun = useIssueWorkBegun(issue.id)
  const over = isFinished(issue) || issue.archived || Boolean(issue.deletedAt)

  const all = pool ? needsYou(pool).forTask(issue.id) : NO_NEEDS
  // The flagged question is the banner's row, so its entry is not a second one.
  const asks = all.filter(
    (entry) => !(issue.needsHuman && entry.sessionId === null && entry.issueId === issue.id),
  )
  // A flagged question the rule does not count yet (blocked, or parked in
  // Backlog) stays readable and answerable here, without the gold.
  const parked =
    issue.needsHuman && pool !== null && !all.some((entry) => entry.issueId === issue.id)
  const asking = (issue.needsHuman && !parked) || asks.length > 0
  const launchable = !workBegun && !over && mayEdit
  const roster = page?.views.row(issue.id).rosterCount
  const empty =
    workBegun && !over && !asking && roster === 0 && (issue.sessionSummary?.total ?? 0) === 0

  return (
    <div data-testid="issue-next">
      <FoldSpace owner={issue.id} resizes>
        {(asking || parked) && (
          <section
            aria-label={asking ? 'Needs you' : 'Question for later'}
            className={cn(
              'mb-3 divide-y rounded-lg border',
              asking
                ? 'divide-attention/20 border-attention/40 bg-attention/[0.07]'
                : 'border-border',
            )}
          >
            <NeedsHumanBanner
              issue={issue}
              busy={busy || !mayEdit}
              parked={parked}
              commands={commands}
            />
            {asks.slice(0, SHOWN).map((entry, index) => (
              <AskRow
                key={entry.key}
                entry={entry}
                issue={issue}
                first={index === 0 && (!issue.needsHuman || parked)}
                onOpenAgent={navigateToSession}
                onNavigate={onNavigate}
                ownAction={(variant) =>
                  entry.reason === 'approve' ? (
                    <Button type="button" variant={variant} size="sm" onClick={openInWork}>
                      Open in Work
                    </Button>
                  ) : mayEdit ? (
                    <Button
                      type="button"
                      variant={variant}
                      size="sm"
                      disabled={busy}
                      onClick={() => onRequestClose('done')}
                    >
                      Mark done
                    </Button>
                  ) : null
                }
              />
            ))}
            {asks.length > SHOWN && (
              <p className="px-4 py-2 type-secondary text-muted-foreground">
                {asks.length - SHOWN} more below this task
              </p>
            )}
          </section>
        )}
      </FoldSpace>

      <div
        className={cn('mb-9 flex flex-col gap-3', asking || parked ? 'empty:mb-6' : 'empty:hidden')}
      >
        <IssueNow issue={issue} onOpenSession={navigateToSession} hideIdle={asking} />

        {empty && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 type-primary text-muted-foreground">
            <p>No agent is on this task.</p>
            <Button type="button" variant="outline" size="sm" onClick={openInWork}>
              Open in Work
            </Button>
          </div>
        )}

        {launchable && (
          <div className="max-w-[26rem]">
            <LaunchBox
              issue={issue}
              busy={busy}
              commands={commands}
              machines={machines}
              quiet={asking}
            />
          </div>
        )}
      </div>
    </div>
  )
})

/** One thing that waits: why, since when, who, and the button that answers it. */
const AskRow = observer(function AskRow({
  entry,
  issue,
  first,
  ownAction,
  onOpenAgent,
  onNavigate,
}: {
  entry: NeedsYouEntry
  issue: IssueViewModel
  first: boolean
  /** The button when this task itself waits, with no agent to open. */
  ownAction: (variant: 'default' | 'outline') => ReactNode
  onOpenAgent: (sessionId: SessionId) => void
  onNavigate: (id: IssueId) => void
}): JSX.Element {
  const resolve = useIssueEdgeResolver()
  const agent = useAgent(entry.sessionId)
  const question = useQuestion(entry)
  const below =
    entry.issueId === issue.id ? undefined : edgeIssue(resolve(entry.issueId as IssueId))
  const variant = first ? 'default' : 'outline'
  const belowText = below ? `${issueDisplayRef(below)} ${below.title}` : undefined
  // The ask itself, in the sidebar's words, so it can be judged from here.
  const text = question ?? agent ?? belowText ?? TASK_ASK[entry.reason]
  const detail = [question ? agent : undefined, question || agent ? belowText : undefined]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="issue-ask">
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex items-baseline gap-2 type-secondary">
          <span className={cn('font-semibold', needsYouInk(entry.reason))}>
            {needsYouLabel(entry.reason)}
          </span>
          {entry.sinceMs > 0 && (
            <PhaseTimer phase="waiting" sinceMs={entry.sinceMs} size={11} mutedWaiting />
          )}
        </p>
        <p className="mt-0.5 type-primary text-pretty text-foreground [overflow-wrap:anywhere]">
          {text}
        </p>
        {detail && <p className="mt-0.5 truncate type-secondary text-muted-foreground">{detail}</p>}
      </div>
      {entry.sessionId !== null ? (
        <Button
          type="button"
          variant={variant}
          size="sm"
          onClick={() => onOpenAgent(asSessionId(entry.sessionId as string))}
        >
          Open agent
        </Button>
      ) : entry.issueId !== issue.id ? (
        <Button
          type="button"
          variant={variant}
          size="sm"
          onClick={() => onNavigate(entry.issueId as IssueId)}
        >
          Open task
        </Button>
      ) : (
        ownAction(variant)
      )}
    </div>
  )
})

/** A read that may still be on its way. */
function arrived<T>(get: () => T): T | undefined {
  try {
    return get()
  } catch (error) {
    if (error !== LOADING) throw error
    return undefined
  }
}

/** The waiting agent's name; its row may still be on the way. */
function useAgent(sessionId: string | null): string | undefined {
  const pool = useWorklistPool()
  if (!pool || sessionId === null) return undefined
  const session = pool.sessionObject(sessionId) as unknown as SessionView
  return arrived(() => sessionDisplayName(session)) ?? 'An agent'
}

/** What is asked, in the words every other screen shows for it. */
function useQuestion(entry: NeedsYouEntry): string | undefined {
  const pool = useWorklistPool()
  return (pool && arrived(() => needsYouQuestion(pool, entry))) || undefined
}

/** Show the task on the flight deck: its top-level task selected, this one in focus. */
function useOpenInWork(id: IssueId): () => void {
  const page = useIssuePageContext()
  const setSelectedIssueId = useUiValue('setSelectedIssueId')
  const setView = useUiValue('setView')
  const { setFocusedIssueId } = useOperatorFocus()
  return () => {
    const root = page?.views.destination(id)
    setSelectedIssueId(root && typeof root !== 'symbol' ? (root.id as IssueId) : id)
    setFocusedIssueId(id)
    setView('workspace')
  }
}
