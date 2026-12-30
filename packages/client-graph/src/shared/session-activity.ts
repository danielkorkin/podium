import type {
  AgentNow,
  AgentNowRecord,
  Reading,
  SessionFeedActivity,
} from '@podium/client-core/live'
import { agentNowOf, lastValue } from '@podium/client-core/live'
import { sessionUnread } from '@podium/client-core/values'
import { machinePathAncestors, machinePathKey, machinePathSeparator } from '@podium/model/browser'
import type { SliceSession } from './slice-types'
/** Scalar history question. Storage can answer the same maximum without
 * exposing session rows or a history map to its caller. */
export interface SessionActivityQuestion {
  kind: 'commandRootActivity'
  roots: readonly string[]
  match?: 'within' | 'exact'
  /** Setup usage excludes shells; ordinary launch recency includes them. */
  agentsOnly?: boolean
  excluded?: readonly string[] | ReadonlySet<string>
}

/** The same folder keys must be filed and notified. POSIX identity is literal,
 * but both /repo and /repo/ contain /repo/src, and / contains absolute paths. */
export function sessionActivityRoots(cwd: string): string[] {
  if (machinePathSeparator(cwd) === '\\') return machinePathAncestors(machinePathKey(cwd))
  const roots = new Set([cwd])
  for (let at = cwd.indexOf('/'); at >= 0; at = cwd.indexOf('/', at + 1)) {
    if (at > 0) roots.add(cwd.slice(0, at))
    roots.add(cwd.slice(0, at + 1))
  }
  return [...roots]
}

/** An entry's time and flag: what the per-session `session.activity` reading also carries. */
export type SessionActivityTime = Pick<SessionFeedActivity, 'activityAt' | 'busy'>

/**
 * A stored session row as a maintained index judges it: what its agent does NOW in the place of
 * what its record says (`agentNowOf`, the rule `SessionModel.agentNow` reads). An index files rows
 * on events and cannot observe a model, so whoever files one files it again when `reading` moves.
 */
export function withAgentNow<T extends SliceSession>(
  row: T,
  reading: Reading<SessionFeedActivity> | undefined,
): T {
  if (row.status !== 'live' && row.status !== 'starting') return row
  return {
    ...row,
    ...currentAgentFields(row, agentNowOf(row as AgentNowRecord, reading)),
    activityAt: sessionActivityAtOf(row.status, row.activityAt, reading),
  }
}

/** Live state and the read cursor joined for a single filing or roll-up. */
export function currentAgentFields(row: SliceSession, { state, live }: AgentNow) {
  const turnFinishedAt = state?.turnFinishedAt ?? null
  return {
    agentState: state,
    agentStateLive: live,
    turnFinishedAt,
    unread: sessionUnread({ readAt: row.readAt, readPending: row.readPending, turnFinishedAt }),
  }
}

/** The row source supplies creation order until the feed answers, and the final
 * activity after a stop. A kept entry for an earlier run cannot date a new start. */
export function sessionActivityAtOf(
  status: string | null | undefined,
  baseline: string | undefined,
  reading: Reading<SessionActivityTime> | undefined,
): string {
  if (status === 'live' || (status === 'starting' && reading?.known)) {
    const at = lastValue(reading)?.activityAt
    if (at) return at
  }
  return baseline ?? ''
}
