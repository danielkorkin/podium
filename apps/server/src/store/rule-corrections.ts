// workspace-scoped (POD-6959)
/**
 * WHAT A PERSON CORRECTED THEIR AGENTS ON, AT REST (POD-8).
 *
 * `rule_corrections` holds one row per correction of one person in one project;
 * `rule_correction_sessions` the sessions it was made in, each once. Private to the person, as
 * person memory is (`person-memory.ts`): every read is by its owner. Not synced, so no write here
 * is captured. `modules/person-memory/corrections.ts` decides what is recorded and proposed.
 */
import type { RepoId, SessionId, UserId } from '@podium/model'
import { and, count, eq, inArray, sql } from 'drizzle-orm'
import type { ruleCorrections } from '../migrations/schema'
import type {
  StoreTables,
  TransactionRunner,
  WorkspaceDb,
  WorkspaceQueries,
} from './executor/sync-drizzle'
import {
  inWorkspace,
  param,
  prepared,
  preparedFamily,
  sameWorkspace,
  WORKSPACE,
} from './executor/sync-drizzle'

export type RuleCorrectionStatus = 'open' | 'written' | 'dismissed'

/** The sessions a correction was made in, with when. */
export interface CorrectionSession {
  readonly sessionId: SessionId
  readonly at: string
}

export interface RuleCorrectionRow
  extends Omit<typeof ruleCorrections.$inferSelect, 'workspaceId' | 'status'> {
  readonly status: RuleCorrectionStatus
  readonly sessions: readonly CorrectionSession[]
}

const idIs = (t: StoreTables) => eq(t.ruleCorrections.id, param(t.ruleCorrections.id, 'id'))
const ownerIs = (t: StoreTables) =>
  eq(t.ruleCorrections.ownerUserId, param(t.ruleCorrections.ownerUserId, 'owner'))

/** A person's corrections, of one project or of all, one row for each session. */
const ofOwner = preparedFamily((db, t, shape: 'project' | 'all') =>
  db
    .select({
      id: t.ruleCorrections.id,
      ownerUserId: t.ruleCorrections.ownerUserId,
      repoId: t.ruleCorrections.repoId,
      text: t.ruleCorrections.text,
      normalized: t.ruleCorrections.normalized,
      status: t.ruleCorrections.status,
      createdAt: t.ruleCorrections.createdAt,
      settledAt: t.ruleCorrections.settledAt,
      sessionId: t.ruleCorrectionSessions.sessionId,
      at: t.ruleCorrectionSessions.at,
    })
    .from(t.ruleCorrections)
    .innerJoin(
      t.ruleCorrectionSessions,
      and(
        sameWorkspace(t.ruleCorrectionSessions, t.ruleCorrections),
        eq(t.ruleCorrectionSessions.correctionId, t.ruleCorrections.id),
      ),
    )
    .where(
      inWorkspace(
        t.ruleCorrections,
        ownerIs(t),
        shape === 'project'
          ? eq(t.ruleCorrections.repoId, param(t.ruleCorrections.repoId, 'repoId'))
          : undefined,
      ),
    )
    .prepare(),
)

const insertCorrection = prepared((db, t) =>
  db
    .insert(t.ruleCorrections)
    .values({
      workspaceId: WORKSPACE,
      id: sql.placeholder('id'),
      ownerUserId: sql.placeholder('ownerUserId'),
      repoId: sql.placeholder('repoId'),
      text: sql.placeholder('text'),
      normalized: sql.placeholder('normalized'),
      status: 'open',
      createdAt: sql.placeholder('createdAt'),
      settledAt: null,
    })
    .prepare(),
)

const insertSession = prepared((db, t) =>
  db
    .insert(t.ruleCorrectionSessions)
    .values({
      workspaceId: WORKSPACE,
      correctionId: sql.placeholder('correctionId'),
      sessionId: sql.placeholder('sessionId'),
      at: sql.placeholder('at'),
    })
    .onConflictDoNothing()
    .prepare(),
)

/** How many corrections one session has recorded. */
const countOfSession = prepared((db, t) =>
  db
    .select({ count: count() })
    .from(t.ruleCorrectionSessions)
    .where(
      inWorkspace(
        t.ruleCorrectionSessions,
        eq(
          t.ruleCorrectionSessions.sessionId,
          param(t.ruleCorrectionSessions.sessionId, 'sessionId'),
        ),
      ),
    )
    .prepare(),
)

/** An open one alone is settled, so a dismissal is never undone. */
const settleCorrection = prepared((db, t) =>
  db
    .update(t.ruleCorrections)
    .set({ status: sql.placeholder('status'), settledAt: sql.placeholder('settledAt') })
    .where(
      inWorkspace(t.ruleCorrections, idIs(t), ownerIs(t), eq(t.ruleCorrections.status, 'open')),
    )
    .returning({ id: t.ruleCorrections.id })
    .prepare(),
)

const deleteCorrection = prepared((db, t) =>
  db
    .delete(t.ruleCorrections)
    .where(inWorkspace(t.ruleCorrections, idIs(t), ownerIs(t)))
    .returning({ id: t.ruleCorrections.id })
    .prepare(),
)

const deleteSessionsOfCorrection = prepared((db, t) =>
  db
    .delete(t.ruleCorrectionSessions)
    .where(
      inWorkspace(
        t.ruleCorrectionSessions,
        eq(
          t.ruleCorrectionSessions.correctionId,
          param(t.ruleCorrectionSessions.correctionId, 'id'),
        ),
      ),
    )
    .prepare(),
)

const deleteSessionsOfOwner = prepared((db, t) =>
  db
    .delete(t.ruleCorrectionSessions)
    .where(
      inWorkspace(
        t.ruleCorrectionSessions,
        inArray(
          t.ruleCorrectionSessions.correctionId,
          db
            .select({ id: t.ruleCorrections.id })
            .from(t.ruleCorrections)
            .where(inWorkspace(t.ruleCorrections, ownerIs(t))),
        ),
      ),
    )
    .prepare(),
)

const deleteOfOwner = prepared((db, t) =>
  db
    .delete(t.ruleCorrections)
    .where(inWorkspace(t.ruleCorrections, ownerIs(t)))
    .prepare(),
)

export class RuleCorrectionsRepository {
  private readonly db: WorkspaceDb
  /** Each write below that is more than one statement runs inside it. */
  readonly transact: TransactionRunner

  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
    this.transact = queries.createOrJoinTransaction
  }

  /** A person's corrections, settled ones included, oldest first. */
  async of(owner: UserId, repoId?: RepoId): Promise<RuleCorrectionRow[]> {
    const rows =
      repoId === undefined
        ? await ofOwner(this.db, 'all').all({ owner })
        : await ofOwner(this.db, 'project').all({ owner, repoId })
    const byId = new Map<string, RuleCorrectionRow & { sessions: CorrectionSession[] }>()
    for (const { sessionId, at, status, ...row } of rows) {
      const known = byId.get(row.id)
      if (known) known.sessions.push({ sessionId, at })
      else
        byId.set(row.id, {
          ...row,
          status: status as RuleCorrectionStatus,
          sessions: [{ sessionId, at }],
        })
    }
    const all = [...byId.values()]
    for (const { sessions } of all) sessions.sort((a, b) => a.at.localeCompare(b.at))
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  async add(
    row: Pick<
      RuleCorrectionRow,
      'id' | 'ownerUserId' | 'repoId' | 'text' | 'normalized' | 'createdAt'
    >,
  ): Promise<void> {
    await insertCorrection(this.db).run({ ...row })
  }

  /** Count a session for a correction; one that counts already changes nothing. */
  async addSession(correctionId: string, session: CorrectionSession): Promise<void> {
    await insertSession(this.db).run({ correctionId, ...session })
  }

  async countOfSession(sessionId: SessionId): Promise<number> {
    const [row] = await countOfSession(this.db).all({ sessionId })
    return Number(row?.count ?? 0)
  }

  /** Settle an open correction of `owner`; `false` when there is none. */
  async settle(
    owner: UserId,
    id: string,
    status: 'written' | 'dismissed',
    settledAt: string,
  ): Promise<boolean> {
    return (await settleCorrection(this.db).all({ owner, id, status, settledAt })).length > 0
  }

  /** Delete a correction of `owner` with its sessions; `false` when there is none. */
  async delete(owner: UserId, id: string): Promise<boolean> {
    return await this.transact(async () => {
      if ((await deleteCorrection(this.db).all({ owner, id })).length === 0) return false
      await deleteSessionsOfCorrection(this.db).run({ id })
      return true
    })
  }

  /** Everything of one person: a removed member's goes with their memory. */
  async deleteOwner(owner: UserId): Promise<void> {
    await this.transact(async () => {
      await deleteSessionsOfOwner(this.db).run({ owner })
      await deleteOfOwner(this.db).run({ owner })
    })
  }
}
