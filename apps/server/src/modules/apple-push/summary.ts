/**
 * ONE MEMBER'S "ALL WORK" SUMMARY (POD-177): what their Live Activity shows, computed from the
 * session, offer, snooze and task rows at the moment it is asked. Nothing is kept.
 */
import {
  type AgentRuntimeState,
  type AllWorkNeedKind,
  type IssueId,
  isAgentConfirmedComputing,
  isIssueClosed,
  isPhaseIssue,
  isSessionReconnecting,
  isSnoozed,
  issueAbandoned,
  type UserId,
} from '@podium/model'
import { formatIssueRef } from '@podium/protocol'
import { attentionNotice } from '../../notify'
import type { SessionStore } from '../../store'
import type { IssueProgressRow, WorkSessionRow } from '../../store/work-summary'
import { MAX_CARD_TEXT, MAX_NEED_TEXT, sessionLabel, shortLine } from './text'

export interface WorkSummary {
  readonly working: number
  readonly waiting: number
  /** When the newest of the waits began, epoch milliseconds; 0 without one. */
  readonly newestWaitAt: number
  readonly needs: {
    readonly sessionId: string
    readonly title: string
    readonly kind: AllWorkNeedKind
    readonly text: string
    /** ISO; null when no record says when the wait began. */
    readonly since: string | null
  } | null
  readonly top: {
    readonly issueId: string
    readonly ref: string
    readonly title: string
    readonly done: number
    readonly total: number
  } | null
  /** When the next snooze ends: what waits then is new, and no write says so. */
  readonly nextSnoozeEnd: number | null
}

/** What the agent's own state asks of the person; undefined when it asks nothing. */
export function needKindOf(state: AgentRuntimeState | undefined): AllWorkNeedKind | undefined {
  if (state?.phase === 'needs_user') return state.need?.kind ?? 'permission'
  if (state?.phase === 'errored') return 'error'
  if (
    state?.phase === 'idle' &&
    (state.idle?.kind === 'question' || state.idle?.kind === 'approval')
  )
    return state.idle.kind
  return undefined
}

const timeOf = (iso: string | undefined): number => {
  const at = Date.parse(iso ?? '')
  return Number.isFinite(at) ? at : 0
}

/** Finished and all leaf tasks under a top-level task: phases, proposals and dropped work aside. */
export function leafProgress(rows: readonly IssueProgressRow[]): { done: number; total: number } {
  const counted = rows.filter((row) => row.stage !== 'proposed' && !issueAbandoned(row))
  const parents = new Set(counted.map((row) => row.parentId))
  const leaves = counted.filter((row) => !parents.has(row.id) && !isPhaseIssue(row))
  return { done: leaves.filter(isIssueClosed).length, total: leaves.length }
}

async function topTask(
  store: SessionStore,
  userId: UserId,
  issueId: IssueId,
): Promise<WorkSummary['top']> {
  const parents = new Map(
    (await store.issues.listIssueAncestorEdges([issueId])).map((edge) => [edge.id, edge.parentId]),
  )
  let rootId = issueId
  const seen = new Set<IssueId>()
  // A parent that is gone, or a cycle, ends the walk.
  for (;;) {
    seen.add(rootId)
    const parent = parents.get(rootId)
    if (!parent || seen.has(parent) || !parents.has(parent)) break
    rootId = parent
  }
  const root = await store.issues.getIssueLive(rootId)
  if (!root || root.deletedAt) return null
  // The session is the member's own; a task of another person's own list is not theirs to read.
  if (root.visibility === 'personal' && root.ownerUserId !== userId) return null
  const progress = leafProgress(
    await store.workSummary.progressOf(await store.issues.subtreeIds(rootId)),
  )
  const prefix = await store.repos.prefixForPath(root.repoPath)
  return {
    issueId: root.id,
    ref: prefix ? formatIssueRef(prefix, root.seq) : `#${root.seq}`,
    title: shortLine(root.title, MAX_CARD_TEXT),
    ...progress,
  }
}

/** A fixed number of reads, whatever the number of sessions. */
export async function workSummaryOf(
  store: SessionStore,
  userId: UserId,
  now: number,
): Promise<WorkSummary> {
  const [live, askingRows, onlineIds] = await Promise.all([
    store.workSummary.liveOf(userId),
    store.workSummary.askingOf(userId),
    store.machineLinks.machineIds(),
  ])
  const askingIds = askingRows.map((row) => row.id)
  const [activity, overlay, offers, tasks] = await Promise.all([
    store.savedReadings.sessionActivities(live.map((row) => row.id)),
    store.sessions.userStateOf(userId, askingIds, now),
    store.sessions.offersOf(askingIds),
    store.workSummary.progressOf([
      ...new Set(askingRows.flatMap((row) => (row.issueId ? [row.issueId] : []))),
    ]),
  ])

  const closedTasks = new Set(tasks.filter(isIssueClosed).map((row) => row.id))
  let nextSnoozeEnd: number | null = null
  const waits: { row: WorkSessionRow; kind: AllWorkNeedKind; text: string; since: number }[] = []
  for (const row of askingRows) {
    // A finished task asks for nothing any more, as in the app.
    if (row.issueId && closedTasks.has(row.issueId)) continue
    const state: { snoozedUntil?: string | null } = overlay.get(row.id) ?? {}
    if (isSnoozed(state, now)) {
      const end = timeOf(state.snoozedUntil ?? undefined)
      if (end > now) nextSnoozeEnd = Math.min(nextSnoozeEnd ?? end, end)
      continue
    }
    const own = needKindOf(row.agentState)
    waits.push({
      row,
      kind: own ?? 'offer',
      text: own
        ? ((row.agentState && attentionNotice('', undefined, row.agentState)?.body) ?? '')
        : (offers[row.id]?.message.trimStart().split('\n', 1)[0] ?? ''),
      since: timeOf(own ? row.agentState?.since : offers[row.id]?.createdAt),
    })
  }
  waits.sort((a, b) => a.since - b.since || (a.row.id < b.row.id ? -1 : 1))

  const online = new Set<string>(onlineIds)
  const activityAt = (row: WorkSessionRow) => activity.get(row.id)?.value.activityAt ?? null
  const working = live.filter((row) =>
    isAgentConfirmedComputing(
      {
        status: 'live',
        reconnecting: isSessionReconnecting('live', online.has(row.machineId)),
        lastActiveAt: row.lastActiveAt,
        agentState: row.agentState,
      },
      now,
      activityAt(row),
    ),
  )
  // The task of the session whose turn began last: steady while agents only report activity.
  const latest = working
    .filter((row) => row.issueId !== null)
    .sort(
      (a, b) => timeOf(b.agentState?.since) - timeOf(a.agentState?.since) || (a.id < b.id ? -1 : 1),
    )[0]
  const first = waits[0]
  return {
    working: working.length,
    waiting: waits.length,
    newestWaitAt: Math.max(0, ...waits.map((wait) => wait.since)),
    needs: first
      ? {
          sessionId: first.row.id,
          title: sessionLabel(first.row),
          kind: first.kind,
          text: shortLine(first.text, MAX_NEED_TEXT),
          since: first.since > 0 ? new Date(first.since).toISOString() : null,
        }
      : null,
    top: latest?.issueId ? await topTask(store, userId, latest.issueId) : null,
    nextSnoozeEnd,
  }
}
