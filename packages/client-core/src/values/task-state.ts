import { isAgentConfirmedComputing } from '@podium/model'
import {
  isFinished,
  issueAbandoned,
  NEEDS_YOU_LABEL,
  type NeedsYouReason,
  needsYouLabel,
} from '@podium/model/browser'
import { withoutShells } from '../focus'
import type { SessionView } from '../session-values'

export interface RankedTaskIssue {
  deletedAt?: string
  needsHuman: boolean
  blocked: boolean
  dependents: readonly { type: string }[]
  gitState?: { shared?: boolean; ahead?: number; merged?: boolean }
  childCount: number
  childDoneCount: number
}

export interface TaskProgress {
  total: number
  done: number
  liveAgents: number
}

export interface TaskProgressIssue {
  id: string
  parentId?: string
  isDraftVessel?: boolean
  stage: string
  type?: string
  closedReason?: string | null
}

/**
 * Descendant progress for several roots over one shared child index.
 *
 * The root itself is deliberately excluded: callers already pass its direct
 * worker count to rankedTaskStateSlots. Draft descendants are not published
 * work and do not participate in either desktop or mobile progress.
 *
 * Tasks, not the phases and parents that group them: the same count as
 * `IssueModel.taskProgress`, for lists read without the pool.
 */
export function taskProgressMap<T extends TaskProgressIssue>(
  issues: readonly T[],
  rootIds: readonly string[],
  workingByIssue: ReadonlyMap<string, number>,
  /** Tasks whose work moved to a spin-off: grouped, not counted. */
  movedOn: ReadonlySet<string> = new Set(),
): Map<string, TaskProgress | null> {
  const childrenOf = new Map<string, T[]>()
  for (const issue of issues) {
    if (issue.isDraftVessel === true || !issue.parentId) continue
    const children = childrenOf.get(issue.parentId)
    if (children) children.push(issue)
    else childrenOf.set(issue.parentId, [issue])
  }

  return new Map(
    rootIds.map((rootId) => {
      let total = 0
      let done = 0
      let liveAgents = 0
      const seen = new Set<string>([rootId])
      /** Whether a counted task sits at or below these children. */
      const walk = (parentId: string): boolean => {
        let members = false
        for (const issue of childrenOf.get(parentId) ?? []) {
          if (seen.has(issue.id)) continue
          seen.add(issue.id)
          liveAgents += workingByIssue.get(issue.id) ?? 0
          if (issue.stage === 'proposed') continue
          const below = walk(issue.id)
          const member = issue.type !== 'phase'
          if (member && !below && !issueAbandoned(issue) && !movedOn.has(issue.id)) {
            total += 1
            if (isFinished(issue)) done += 1
          }
          members ||= member || below
        }
        return members
      }
      walk(rootId)
      return [rootId, total === 0 && liveAgents === 0 ? null : { total, done, liveAgents }] as const
    }),
  )
}

export type TaskStateSlot =
  | { kind: 'deleted' }
  | { kind: 'needs-human'; reason: NeedsYouReason | null }
  | { kind: 'blocked' }
  | { kind: 'blocking' }
  | { kind: 'live'; count: number }
  | { kind: 'merge'; ahead: number }
  | { kind: 'subtree'; done: number; total: number }

export type TaskStateWord = {
  text: string
  tone: 'attention' | 'alert' | 'live' | 'quiet'
}

/** Commits waiting to land. Shared checkouts have no meaningful merge axis. */
export function taskAheadCount(issue: RankedTaskIssue): number {
  // A merged branch has nothing to land, whatever `ahead` last counted (POD-2151).
  if (issue.gitState?.merged === true) return 0
  return issue.gitState?.shared ? 0 : (issue.gitState?.ahead ?? 0)
}

/** The canonical state rank used by desktop cards and iPhone rows. */
export function rankedTaskStateSlots(
  issue: RankedTaskIssue,
  options: {
    workingAgents: number
    progress?: TaskProgress | null
    /** Why it needs you, from the shared list; absent, the task's own flag answers. */
    needs?: NeedsYouReason | null
  },
): TaskStateSlot[] {
  const slots: TaskStateSlot[] = []
  if (issue.deletedAt) slots.push({ kind: 'deleted' })
  if (options.needs !== undefined ? options.needs !== null : issue.needsHuman && !issue.blocked)
    slots.push({ kind: 'needs-human', reason: options.needs ?? null })
  if (issue.blocked) slots.push({ kind: 'blocked' })
  if (issue.dependents.some((dependency) => dependency.type === 'blocked-by')) {
    slots.push({ kind: 'blocking' })
  }
  const live = options.workingAgents + (options.progress?.liveAgents ?? 0)
  if (live > 0) slots.push({ kind: 'live', count: live })
  const ahead = taskAheadCount(issue)
  if (ahead > 0) slots.push({ kind: 'merge', ahead })
  const subtree =
    options.progress !== undefined
      ? options.progress
      : issue.childCount > 0
        ? { total: issue.childCount, done: issue.childDoneCount, liveAgents: 0 }
        : null
  if (subtree && subtree.total > 0) {
    slots.push({ kind: 'subtree', done: subtree.done, total: subtree.total })
  }
  return slots
}

/** The single highest-ranked phrase a phone row has room to show. */
export function taskStateWord(
  issue: RankedTaskIssue,
  workingAgents: number,
  progress?: TaskProgress | null,
  needs?: NeedsYouReason | null,
): TaskStateWord | null {
  const [top] = rankedTaskStateSlots(issue, { workingAgents, progress, needs })
  if (!top) return null
  switch (top.kind) {
    case 'deleted':
      return { text: 'deleted', tone: 'alert' }
    case 'needs-human':
      return {
        text: top.reason ? needsYouLabel(top.reason) : NEEDS_YOU_LABEL,
        tone: top.reason === 'failed' ? 'alert' : 'attention',
      }
    case 'blocked':
      return { text: 'blocked', tone: 'alert' }
    case 'blocking':
      return { text: 'blocking', tone: 'alert' }
    case 'live':
      return { text: `${top.count} working`, tone: 'live' }
    case 'merge':
      return { text: `↑${top.ahead} to land`, tone: 'attention' }
    case 'subtree':
      return { text: `${top.done}/${top.total}`, tone: 'quiet' }
  }
}

/** The desktop and iPhone spelling of a confirmed computing-agent count. */
export function confirmedWorkingAgentCount(sessions: readonly SessionView[], now: number): number {
  return withoutShells([...sessions]).reduce(
    (count, session) => count + (isAgentConfirmedComputing(session, now) ? 1 : 0),
    0,
  )
}

/** Confirmed workers keyed through canonical issue membership. */
export function confirmedWorkingAgentCountsByIssue<
  T extends { id: string; memberSessionIds?: readonly string[] },
>(issues: readonly T[], sessions: readonly SessionView[], now: number): Map<string, number> {
  const sessionById = new Map(sessions.map((session) => [session.sessionId as string, session]))
  const counts = new Map<string, number>()
  for (const issue of issues) {
    const members = (issue.memberSessionIds ?? [])
      .map((id) => sessionById.get(id))
      .filter((session): session is SessionView => session !== undefined)
    counts.set(issue.id, confirmedWorkingAgentCount(members, now))
  }
  return counts
}
