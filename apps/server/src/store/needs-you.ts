// workspace-scoped (POD-6959)
/**
 * THE ROWS THE ALERT RULE READS (POD-251): narrow reads over sessions, issues and events for
 * `modules/notify/needs-you.ts`. Nothing is kept.
 */
import type { IssueId, SessionId, UserId } from '@podium/model'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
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
  sameWorkspace,
} from './executor/sync-drizzle'
import { offerOfRow, parseAgentState } from './sessions'
import type { OfferRecord, SessionRow } from './types'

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

/** One session with its offer and its owner's snooze: three rows by key in one statement. */
const agentFacts = prepared((db, t) =>
  db
    .select({
      ownerUserId: t.sessions.ownerUserId,
      issueId: t.sessions.issueId,
      status: t.sessions.status,
      archived: t.sessions.archived,
      deletedAt: t.sessions.deletedAt,
      name: t.sessions.name,
      title: t.sessions.title,
      cwd: t.sessions.cwd,
      role: t.sessions.role,
      agentStateJson: t.sessions.agentStateJson,
      offer: {
        message: t.offers.message,
        actions: t.offers.actions,
        artifacts: t.offers.artifacts,
        createdAt: t.offers.createdAt,
        inputSeenAt: t.offers.inputSeenAt,
      },
      // Named apart: a row comes back by column name, and the offer has a `created_at` too.
      snoozedAt: sql<string | null>`${t.snoozes.createdAt}`.as('snoozed_at'),
      snoozedUntil: t.snoozes.snoozedUntil,
    })
    .from(t.sessions)
    .leftJoin(
      t.offers,
      and(sameWorkspace(t.offers, t.sessions), eq(t.offers.sessionId, t.sessions.id)),
    )
    .leftJoin(
      t.snoozes,
      and(
        sameWorkspace(t.snoozes, t.sessions),
        eq(t.snoozes.userId, t.sessions.ownerUserId),
        eq(t.snoozes.sessionId, t.sessions.id),
      ),
    )
    .where(inWorkspace(t.sessions, eq(t.sessions.id, param(t.sessions.id, 'sessionId'))))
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

/** What the rule asks of one agent, a deleted one included. */
export interface AlertAgentRow
  extends Pick<
    SessionRow,
    'issueId' | 'status' | 'archived' | 'name' | 'title' | 'cwd' | 'role' | 'agentState'
  > {
  readonly ownerUserId: UserId
  readonly deletedAt: string | null
  readonly offer: OfferRecord | undefined
  /** The owner's snooze, a past one included; `until` null: until its next message. */
  readonly snooze: { readonly until: string | null } | undefined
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

  async agentOf(sessionId: SessionId): Promise<AlertAgentRow | undefined> {
    const row = await agentFacts(this.db).get({ sessionId })
    if (!row) return undefined
    const { agentStateJson, offer, snoozedAt, snoozedUntil, ...session } = row
    return {
      ...session,
      status: session.status as SessionRow['status'],
      agentState: parseAgentState(agentStateJson),
      offer: offer ? offerOfRow(offer) : undefined,
      snooze: snoozedAt === null ? undefined : { until: snoozedUntil },
    }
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
