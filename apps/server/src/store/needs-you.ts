// workspace-scoped (POD-6959)
/**
 * THE ROWS THE ALERT RULE READS (POD-251): narrow reads over sessions, issues and events for
 * `modules/notify/needs-you.ts`. Nothing is kept.
 */
import type { IssueId, SessionId } from '@podium/model'
import { desc, eq, isNull, sql } from 'drizzle-orm'
import { dialectOf } from './executor/dialect-prepared'
import type { WorkspaceDb, WorkspaceQueries } from './executor/sync-drizzle'
import {
  inListOf,
  inListSize,
  inListValues,
  inWorkspace,
  param,
  prepared,
  preparedFamily,
} from './executor/sync-drizzle'

const IDS = 500

/** Every session that asks a person, through the partial index `idx_sessions_asking`. */
const askingSessions = prepared((db, t) =>
  db
    .select({ id: t.sessions.id, issueId: t.sessions.issueId })
    .from(t.sessions)
    .where(
      inWorkspace(
        t.sessions,
        // A literal, not a parameter: it proves the partial index's predicate on either engine.
        eq(t.sessions.asksUser, dialectOf(db) === 'pg' ? sql`true` : sql`1`),
      ),
    )
    .prepare(),
)

const coordinatorSessions = preparedFamily((db, t, size: number) =>
  db
    .select({ id: t.sessions.id, status: t.sessions.status, archived: t.sessions.archived })
    .from(t.sessions)
    .where(
      inWorkspace(t.sessions, inListOf(t.sessions.id, size, 'ids'), isNull(t.sessions.deletedAt)),
    )
    .prepare(),
)

const tasksOfIds = preparedFamily((db, t, size: number) =>
  db
    .select({
      id: t.issues.id,
      parentId: t.issues.parentId,
      stage: t.issues.stage,
      closedReason: t.issues.closedReason,
      coordinatorSessionId: t.issues.coordinatorSessionId,
    })
    .from(t.issues)
    .where(inWorkspace(t.issues, inListOf(t.issues.id, size, 'ids'), isNull(t.issues.deletedAt)))
    .prepare(),
)

/** The newest stage change of a task, through `idx_podium_events_kind_subject_id`. */
const latestStageChange = prepared((db, t) =>
  db
    .select({ id: t.podiumEvents.id, payload: t.podiumEvents.payload })
    .from(t.podiumEvents)
    .where(
      inWorkspace(
        t.podiumEvents,
        eq(t.podiumEvents.kind, 'issue.stage_changed'),
        eq(t.podiumEvents.subject, param(t.podiumEvents.subject, 'issueId')),
      ),
    )
    .orderBy(desc(t.podiumEvents.id))
    .limit(1)
    .prepare(),
)

export interface AlertTaskRow {
  readonly id: IssueId
  readonly parentId: IssueId | null
  readonly stage: string
  readonly closedReason: string | null
  readonly coordinatorSessionId: SessionId | null
}

export interface StageChange {
  readonly id: number
  readonly to: string | undefined
  /** No agent caused it: a person moved the task. */
  readonly byPerson: boolean
  readonly userId: string | undefined
}

export class NeedsYouReads {
  private readonly db: WorkspaceDb

  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
  }

  async asking(): Promise<{ id: SessionId; issueId: IssueId | null }[]> {
    return await askingSessions(this.db).all({})
  }

  /** Whether each of these sessions could still coordinate; a deleted one is left out. */
  async coordinatorsOf(
    ids: readonly SessionId[],
  ): Promise<{ id: SessionId; status: string; archived: boolean }[]> {
    const out: { id: SessionId; status: string; archived: boolean }[] = []
    for (let at = 0; at < ids.length; at += IDS) {
      const chunk = ids.slice(at, at + IDS)
      const size = inListSize(chunk.length)
      out.push(...(await coordinatorSessions(this.db, size).all(inListValues(chunk, size, 'ids'))))
    }
    return out
  }

  async tasksOf(ids: readonly IssueId[]): Promise<AlertTaskRow[]> {
    const out: AlertTaskRow[] = []
    for (let at = 0; at < ids.length; at += IDS) {
      const chunk = ids.slice(at, at + IDS)
      const size = inListSize(chunk.length)
      out.push(...(await tasksOfIds(this.db, size).all(inListValues(chunk, size, 'ids'))))
    }
    return out
  }

  async latestStageChange(issueId: IssueId): Promise<StageChange | undefined> {
    const row = await latestStageChange(this.db).get({ issueId })
    if (!row) return undefined
    const payload = payloadOf(row.payload)
    return {
      id: Number(row.id),
      to: typeof payload.to === 'string' ? payload.to : undefined,
      byPerson: typeof payload.causedBySessionId !== 'string',
      userId: typeof payload.causedByUserId === 'string' ? payload.causedByUserId : undefined,
    }
  }
}

function payloadOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string') return (value ?? {}) as Record<string, unknown>
  try {
    return JSON.parse(value) as Record<string, unknown>
  } catch {
    return {}
  }
}
