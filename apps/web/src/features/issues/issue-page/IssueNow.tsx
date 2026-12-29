import type { SessionView } from '@podium/client-core/session-values'
/**
 * WHO IS WORKING on this task right now, one row each (POD-591). What waits on
 * you is the block above it (./IssueNext.tsx), so a waiting agent has no row
 * here. With nobody working the answer is one quiet line, or nothing when
 * `hideIdle` says something louder is already on screen.
 */
import { motionPhase, motionTiming } from '@podium/client-core/values'
import type { SessionModel } from '@podium/client-graph/models'
import { isFinished } from '@podium/model/browser'
import type { JSX } from 'react'
import type { IssueViewModel } from '@/app/store'
import { agentFleetTileTint, agentIconFor } from '@/lib/agent-tone'
import { PhaseTimer } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { sessionDisplayName } from '@/lib/WorkerLabel'
import { issueObserver as observer } from './issue-observer'
import { useIssuePageContext } from './issue-page-data'

/** A long fleet folds: the rail's roster names everyone. */
const SHOWN = 3

export const IssueNow = observer(function IssueNow({
  issue,
  sessions: suppliedSessions,
  onOpenSession,
  hideIdle = false,
}: {
  issue: IssueViewModel
  sessions?: SessionView[]
  onOpenSession: (sessionId: SessionView['sessionId']) => void
  hideIdle?: boolean
}): JSX.Element | null {
  const page = useIssuePageContext()
  // Refused (POD-7595): no count from what happens to be in memory; the
  // Sessions block says it is not available.
  if (!suppliedSessions && page?.views.row(issue.id).sessionsUnavailable) return null
  const sessions = suppliedSessions ?? page?.views.row(issue.id).lists.liveMembers.get() ?? []
  if (typeof sessions === 'symbol') throw sessions
  const total = suppliedSessions
    ? suppliedSessions.length
    : (page?.views.row(issue.id).rosterCount ?? 0)
  if (typeof total === 'symbol') throw total
  if (total === 0) return null

  const working = sessions.filter(
    (session) =>
      ('motion' in session
        ? isFinished(issue)
          ? 'done'
          : (session as SessionModel).motion
        : motionPhase(session, issue)) === 'working',
  )
  if (working.length === 0) {
    if (hideIdle) return null
    return (
      <p className="type-secondary text-text-dim" data-testid="issue-now">
        {total} session{total === 1 ? '' : 's'}, none working
      </p>
    )
  }
  const rest = working.length - SHOWN

  return (
    <section
      aria-label="Working now"
      className="rounded-lg border border-border/60 p-1"
      data-testid="issue-now"
    >
      {working.slice(0, SHOWN).map((session) => {
        const AgentIcon = agentIconFor(session.agentKind)
        const timing = motionTiming(session)
        return (
          <button
            data-pressable
            key={session.sessionId}
            type="button"
            className="flex min-h-8 w-full items-center gap-2.5 rounded-sm px-3 py-1.5 text-left transition-colors hover:bg-wash"
            onClick={() => onOpenSession(session.sessionId)}
          >
            <span
              className={cn(
                'flex size-[19px] flex-none items-center justify-center rounded-sm border',
                agentFleetTileTint(session.agentKind),
              )}
            >
              {AgentIcon ? <AgentIcon size={12} strokeWidth={1.8} aria-hidden="true" /> : '✳'}
            </span>
            <span className="min-w-0 flex-1 truncate type-primary text-foreground">
              {sessionDisplayName(session)}
            </span>
            <span className="type-secondary text-live">Working</span>
            <PhaseTimer
              phase={timing.phase}
              sinceMs={timing.sinceMs}
              {...(timing.baseMs !== undefined ? { baseMs: timing.baseMs } : {})}
              {...(timing.totalMs !== undefined ? { totalMs: timing.totalMs } : {})}
              size={11}
            />
          </button>
        )
      })}
      {rest > 0 && <p className="px-3 py-1.5 type-secondary text-text-dim">{rest} more working</p>}
    </section>
  )
})
