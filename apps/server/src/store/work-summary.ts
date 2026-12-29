// workspace-scoped (POD-6959)
/**
 * THE ROWS OF ONE PERSON'S "ALL WORK" SUMMARY (POD-177): narrow reads over sessions and issues,
 * for `modules/apple-push/summary.ts`. Nothing is kept.
 */
import { AgentRuntimeState, type IssueId, type SessionId, type UserId } from '@podium/model'
import { eq, isNull, sql } from 'drizzle-orm'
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
  type StoreTables,
} from './executor/sync-drizzle'

const columns = (t: StoreTables) => ({
  id: t.sessions.id,
  name: t.sessions.name,
  title: t.sessions.title,
  issueId: t.sessions.issueId,
  machineId: t.sessions.machineId,
  lastActiveAt: t.sessions.lastActiveAt,
  agentStateJson: t.sessions.agentStateJson,
})

/** The person's running sessions, through `idx_sessions_status`. */
const liveSessionsOfOwner = prepared((db, t) =>
  db
    .select(columns(t))
    .from(t.sessions)
    .where(
      inWorkspace(
        t.sessions,
        eq(t.sessions.status, 'live'),
        eq(t.sessions.ownerUserId, param(t.sessions.ownerUserId, 'owner')),
        eq(t.sessions.archived, false),
        isNull(t.sessions.deletedAt),
      ),
    )
    .prepare(),
)

/** The person's sessions that wait for them, through `idx_sessions_asking`. */
const askingSessionsOfOwner = prepared((db, t) =>
  db
    .select(columns(t))
    .from(t.sessions)
    .where(
      inWorkspace(
        t.sessions,
        // A literal, not a parameter: it proves the partial index's predicate on either engine.
        eq(t.sessions.asksUser, dialectOf(db) === 'pg' ? sql`true` : sql`1`),
        eq(t.sessions.ownerUserId, param(t.sessions.ownerUserId, 'owner')),
      ),
    )
    .prepare(),
)

const progressOfIssues = preparedFamily((db, t, size: number) =>
  db
    .select({
      id: t.issues.id,
      parentId: t.issues.parentId,
      stage: t.issues.stage,
      closedReason: t.issues.closedReason,
      type: t.issues.type,
    })
    .from(t.issues)
    .where(inWorkspace(t.issues, inListOf(t.issues.id, size, 'ids'), isNull(t.issues.deletedAt)))
    .prepare(),
)

export interface WorkSessionRow {
  readonly id: SessionId
  readonly name: string | null
  readonly title: string
  readonly issueId: IssueId | null
  readonly machineId: string
  readonly lastActiveAt: string
  readonly agentState: AgentRuntimeState | undefined
}

export interface IssueProgressRow {
  readonly id: IssueId
  readonly parentId: IssueId | null
  readonly stage: string
  readonly closedReason: string | null
  readonly type: string
}

function stateOf(json: string | null): AgentRuntimeState | undefined {
  if (json === null) return undefined
  try {
    const parsed = AgentRuntimeState.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

const withState = <R extends { agentStateJson: string | null }>({ agentStateJson, ...row }: R) => ({
  ...row,
  agentState: stateOf(agentStateJson),
})

export class WorkSummaryReads {
  private readonly db: WorkspaceDb

  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
  }

  async liveOf(owner: UserId): Promise<WorkSessionRow[]> {
    return (await liveSessionsOfOwner(this.db).all({ owner })).map(withState)
  }

  async askingOf(owner: UserId): Promise<WorkSessionRow[]> {
    return (await askingSessionsOfOwner(this.db).all({ owner })).map(withState)
  }

  async progressOf(ids: readonly IssueId[]): Promise<IssueProgressRow[]> {
    const out: IssueProgressRow[] = []
    for (let at = 0; at < ids.length; at += 500) {
      const chunk = ids.slice(at, at + 500)
      const size = inListSize(chunk.length)
      out.push(...(await progressOfIssues(this.db, size).all(inListValues(chunk, size, 'ids'))))
    }
    return out
  }
}
