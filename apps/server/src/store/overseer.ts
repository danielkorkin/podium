// workspace-scoped (POD-6959)
/**
 * THE OVERSEER'S RUNS AND THEIR LOG (POD-154; docs/design/POD-149-overseer.md §1, §4).
 *
 * `overseer_runs` has one row per time a person left with away mode on, `overseer_entries` what
 * happened in it. Ids start with their time (`overseerId`), so id order is time order.
 *
 * A person has at most one open run: the unique index refuses a second, so a start that loses the
 * race finds the run there is. The moves of a run are guarded updates: of two handovers the first
 * wins, and an ended run changes no more.
 *
 * Both are synced tables (records `overseerRun`, `overseerEntry`): every write runs as one
 * change-log commit (`ChangeLogCommit`, POD-6920), so the feed and the rows commit together, and
 * inside a caller's transaction they commit with it.
 */

import {
  type IssueId,
  type OverseerEntryKind,
  type OverseerEntryState,
  type OverseerHandoverSource,
  overseerId,
  type SessionId,
  type UserId,
} from '@podium/model'
import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm'
import type { overseerEntries, overseerRuns } from '../migrations/schema'
import { captureWrite } from '../sync/capture-pg'
import { type ChangeLogCommit, inChangeLogTransaction } from './change-log-commit'
import type {
  StoreTables,
  TransactionRunner,
  WorkspaceDb,
  WorkspaceQueries,
} from './executor/sync-drizzle'
import {
  inListOf,
  inListSize,
  inListValues,
  inWorkspace,
  param,
  prepared,
  preparedFamily,
  WORKSPACE,
} from './executor/sync-drizzle'

export type OverseerRunRow = Omit<typeof overseerRuns.$inferSelect, 'workspaceId'>
export type OverseerEntryRow = Omit<typeof overseerEntries.$inferSelect, 'workspaceId'>

/** Runs every write as one change-log commit (POD-6920). */
export type OverseerFeedCapture = ChangeLogCommit

/** How many of a person's runs are kept; an older one goes with its entries. */
export const OVERSEER_RUNS_KEPT = 30

/** How many entries one read of a run returns at most. */
export const OVERSEER_ENTRIES_CEILING = 500

const RUN_COLUMNS = (t: StoreTables) => ({
  id: t.overseerRuns.id,
  ownerUserId: t.overseerRuns.ownerUserId,
  startedAt: t.overseerRuns.startedAt,
  sessionId: t.overseerRuns.sessionId,
  starts: t.overseerRuns.starts,
  sessionStartedAt: t.overseerRuns.sessionStartedAt,
  handoverAskedAt: t.overseerRuns.handoverAskedAt,
  endedAt: t.overseerRuns.endedAt,
  handover: t.overseerRuns.handover,
  handoverSource: t.overseerRuns.handoverSource,
})

const ENTRY_COLUMNS = (t: StoreTables) => ({
  id: t.overseerEntries.id,
  runId: t.overseerEntries.runId,
  ownerUserId: t.overseerEntries.ownerUserId,
  kind: t.overseerEntries.kind,
  body: t.overseerEntries.body,
  createdAt: t.overseerEntries.createdAt,
  sessionId: t.overseerEntries.sessionId,
  issueId: t.overseerEntries.issueId,
  promptId: t.overseerEntries.promptId,
  needs: t.overseerEntries.needs,
  why: t.overseerEntries.why,
  optionsJson: t.overseerEntries.optionsJson,
  state: t.overseerEntries.state,
  answer: t.overseerEntries.answer,
  settledAt: t.overseerEntries.settledAt,
})

const runIs = (t: StoreTables) => eq(t.overseerRuns.id, param(t.overseerRuns.id, 'id'))
const ownerIs = (t: StoreTables) =>
  eq(t.overseerRuns.ownerUserId, param(t.overseerRuns.ownerUserId, 'owner'))
const isOpen = (t: StoreTables) => isNull(t.overseerRuns.endedAt)
const entryOfRun = (t: StoreTables) =>
  eq(t.overseerEntries.runId, param(t.overseerEntries.runId, 'runId'))

// Every query this repository runs, prepared once per store [POD-6147].

const runsOfIds = preparedFamily((db, t, size: number) =>
  db
    .select(RUN_COLUMNS(t))
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, inListOf(t.overseerRuns.id, size, 'ids')))
    .prepare(),
)

/** One page of every run in id order: the record builder's full stream. */
const runsAfter = prepared((db, t) =>
  db
    .select(RUN_COLUMNS(t))
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, gt(t.overseerRuns.id, param(t.overseerRuns.id, 'after'))))
    .orderBy(asc(t.overseerRuns.id))
    .limit(sql.placeholder('limit'))
    .prepare(),
)

const entriesOfIds = preparedFamily((db, t, size: number) =>
  db
    .select(ENTRY_COLUMNS(t))
    .from(t.overseerEntries)
    .where(inWorkspace(t.overseerEntries, inListOf(t.overseerEntries.id, size, 'ids')))
    .prepare(),
)

/** One page of every entry in id order: the record builder's full stream. */
const entriesAfter = prepared((db, t) =>
  db
    .select(ENTRY_COLUMNS(t))
    .from(t.overseerEntries)
    .where(
      inWorkspace(
        t.overseerEntries,
        gt(t.overseerEntries.id, param(t.overseerEntries.id, 'after')),
      ),
    )
    .orderBy(asc(t.overseerEntries.id))
    .limit(sql.placeholder('limit'))
    .prepare(),
)

const openRunOfOwner = prepared((db, t) =>
  db
    .select(RUN_COLUMNS(t))
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, ownerIs(t), isOpen(t)))
    .limit(1)
    .prepare(),
)

const runOfId = prepared((db, t) =>
  db
    .select(RUN_COLUMNS(t))
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, runIs(t)))
    .limit(1)
    .prepare(),
)

/** The person's newest run, open or over. */
const newestRunOfOwner = prepared((db, t) =>
  db
    .select(RUN_COLUMNS(t))
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, ownerIs(t)))
    .orderBy(desc(t.overseerRuns.id))
    .limit(1)
    .prepare(),
)

/** The person's newest ended run that left a handover: what the next run is given. */
const lastHandoverOfOwner = prepared((db, t) =>
  db
    .select(RUN_COLUMNS(t))
    .from(t.overseerRuns)
    .where(
      inWorkspace(
        t.overseerRuns,
        ownerIs(t),
        isNotNull(t.overseerRuns.endedAt),
        isNotNull(t.overseerRuns.handover),
      ),
    )
    .orderBy(desc(t.overseerRuns.id))
    .limit(1)
    .prepare(),
)

/** A person's runs past the number kept, newest first. */
const runsPastKept = prepared((db, t) =>
  db
    .select({ id: t.overseerRuns.id })
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, ownerIs(t)))
    .orderBy(desc(t.overseerRuns.id))
    .limit(OVERSEER_RUNS_KEPT)
    .offset(OVERSEER_RUNS_KEPT)
    .prepare(),
)

/** One run's newest entries, newest first: a bounded tail of the log. */
const newestEntriesOfRun = prepared((db, t) =>
  db
    .select(ENTRY_COLUMNS(t))
    .from(t.overseerEntries)
    .where(
      inWorkspace(
        t.overseerEntries,
        entryOfRun(t),
        eq(t.overseerEntries.ownerUserId, param(t.overseerEntries.ownerUserId, 'owner')),
      ),
    )
    .orderBy(desc(t.overseerEntries.id))
    .limit(sql.placeholder('limit'))
    .prepare(),
)

/** What waits for the person in one run, oldest first: through the run's own entries. */
const openItemsOfRun = prepared((db, t) =>
  db
    .select(ENTRY_COLUMNS(t))
    .from(t.overseerEntries)
    .where(
      inWorkspace(
        t.overseerEntries,
        entryOfRun(t),
        eq(t.overseerEntries.ownerUserId, param(t.overseerEntries.ownerUserId, 'owner')),
        eq(t.overseerEntries.state, 'open'),
      ),
    )
    .orderBy(asc(t.overseerEntries.id))
    .limit(OVERSEER_ENTRIES_CEILING)
    .prepare(),
)

const insertRun = prepared((db, t) =>
  captureWrite(
    db
      .insert(t.overseerRuns)
      .values({
        workspaceId: WORKSPACE,
        id: sql.placeholder('id'),
        ownerUserId: sql.placeholder('owner'),
        startedAt: sql.placeholder('startedAt'),
      })
      .returning(RUN_COLUMNS(t)),
  ).prepare(),
)

/** Give an open run its next session. */
const setRunSession = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerRuns)
      .set({
        sessionId: sql.placeholder('sessionId'),
        sessionStartedAt: sql.placeholder('at'),
        starts: sql`${t.overseerRuns.starts} + 1`,
      })
      .where(
        inWorkspace(
          t.overseerRuns,
          runIs(t),
          and(isOpen(t), isNull(t.overseerRuns.handoverAskedAt)),
        ),
      )
      .returning(RUN_COLUMNS(t)),
  ).prepare(),
)

const setHandoverAsked = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerRuns)
      .set({ handoverAskedAt: sql.placeholder('at') })
      .where(
        inWorkspace(
          t.overseerRuns,
          runIs(t),
          and(isOpen(t), isNull(t.overseerRuns.handoverAskedAt)),
        ),
      )
      .returning(RUN_COLUMNS(t)),
  ).prepare(),
)

/** The session's own handover: its open run, once. */
const setHandover = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerRuns)
      .set({ handover: sql.placeholder('handover'), handoverSource: sql.placeholder('source') })
      .where(inWorkspace(t.overseerRuns, runIs(t), and(isOpen(t), isNull(t.overseerRuns.handover))))
      .returning(RUN_COLUMNS(t)),
  ).prepare(),
)

const setRunEnded = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerRuns)
      .set({ endedAt: sql.placeholder('at') })
      .where(inWorkspace(t.overseerRuns, runIs(t), isOpen(t)))
      .returning(RUN_COLUMNS(t)),
  ).prepare(),
)

const insertEntry = prepared((db, t) =>
  captureWrite(
    db
      .insert(t.overseerEntries)
      .values({
        workspaceId: WORKSPACE,
        id: sql.placeholder('id'),
        runId: sql.placeholder('runId'),
        ownerUserId: sql.placeholder('owner'),
        kind: sql.placeholder('kind'),
        body: sql.placeholder('body'),
        createdAt: sql.placeholder('createdAt'),
        sessionId: sql.placeholder('sessionId'),
        issueId: sql.placeholder('issueId'),
        promptId: sql.placeholder('promptId'),
        needs: sql.placeholder('needs'),
        why: sql.placeholder('why'),
        optionsJson: sql.placeholder('optionsJson'),
        state: sql.placeholder('state'),
      })
      .returning(ENTRY_COLUMNS(t)),
  ).prepare(),
)

/** Settle an entry that waits. Guarded on `open`, so of two settles the first wins. */
const settleOpenEntry = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerEntries)
      .set({
        state: sql.placeholder('state'),
        answer: sql.placeholder('answer'),
        settledAt: sql.placeholder('at'),
      })
      .where(
        inWorkspace(
          t.overseerEntries,
          eq(t.overseerEntries.id, param(t.overseerEntries.id, 'id')),
          eq(t.overseerEntries.state, 'open'),
        ),
      )
      .returning(ENTRY_COLUMNS(t)),
  ).prepare(),
)

const raiseHeldEntry = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerEntries)
      .set({ kind: 'blocked' })
      .where(
        inWorkspace(
          t.overseerEntries,
          eq(t.overseerEntries.id, param(t.overseerEntries.id, 'id')),
          eq(t.overseerEntries.kind, 'held'),
          eq(t.overseerEntries.state, 'open'),
        ),
      )
      .returning(ENTRY_COLUMNS(t)),
  ).prepare(),
)

const setWayToAnswer = prepared((db, t) =>
  captureWrite(
    db
      .update(t.overseerEntries)
      .set({ needs: sql.placeholder('needs'), optionsJson: sql.placeholder('optionsJson') })
      .where(
        inWorkspace(
          t.overseerEntries,
          eq(t.overseerEntries.id, param(t.overseerEntries.id, 'id')),
          eq(t.overseerEntries.state, 'open'),
        ),
      )
      .returning(ENTRY_COLUMNS(t)),
  ).prepare(),
)

const deleteEntriesOfRun = prepared((db, t) =>
  captureWrite(
    db
      .delete(t.overseerEntries)
      .where(inWorkspace(t.overseerEntries, entryOfRun(t)))
      .returning({ id: t.overseerEntries.id }),
  ).prepare(),
)

const deleteRunOfId = prepared((db, t) =>
  captureWrite(
    db
      .delete(t.overseerRuns)
      .where(inWorkspace(t.overseerRuns, runIs(t)))
      .returning({ id: t.overseerRuns.id }),
  ).prepare(),
)

const runIdsOfOwner = prepared((db, t) =>
  db
    .select({ id: t.overseerRuns.id })
    .from(t.overseerRuns)
    .where(inWorkspace(t.overseerRuns, ownerIs(t)))
    .prepare(),
)

/** One thing that happened in a run. */
export interface NewOverseerEntry {
  readonly kind: OverseerEntryKind
  readonly body: string
  readonly sessionId?: SessionId | null
  readonly issueId?: IssueId | null
  readonly promptId?: string | null
  readonly needs?: string | null
  readonly why?: string | null
  readonly options?: readonly string[] | null
  /** `open` on an entry that waits for the person. */
  readonly state?: OverseerEntryState | null
}

export class OverseerRepository {
  private readonly scope: WorkspaceDb
  protected readonly createOrJoinTransaction: TransactionRunner
  private feedCapture: OverseerFeedCapture | undefined

  /** One workspace's queries: its runs are that workspace's (POD-6959). */
  constructor(queries: WorkspaceQueries) {
    this.scope = queries.db
    this.createOrJoinTransaction = queries.createOrJoinTransaction
  }

  /** Resolved on every access so ambient transaction routing applies [POD-3221 rule 34a]. */
  private get db(): WorkspaceDb {
    return this.scope
  }

  /** Install the change-log commit every write runs as. */
  setFeedCapture(capture: OverseerFeedCapture): () => void {
    this.feedCapture = capture
    return () => {
      if (this.feedCapture === capture) this.feedCapture = undefined
    }
  }

  /** THE ONE WRITE FUNNEL: each write is one change-log commit, a savepoint inside another. */
  private async write<T>(query: () => Promise<T>): Promise<T> {
    return await inChangeLogTransaction(this.feedCapture, this.createOrJoinTransaction, query)
  }

  /** The runs among `ids`, for the record builder. */
  async runsByIds(ids: readonly string[]): Promise<OverseerRunRow[]> {
    const out: OverseerRunRow[] = []
    for (const chunk of chunksOf(ids)) {
      const size = inListSize(chunk.length)
      out.push(...(await runsOfIds(this.db, size).all(inListValues(chunk, size, 'ids'))))
    }
    return out
  }

  /** Every run, a page at a time in id order: the record builder's full stream. */
  async *runPages(pageSize = 500): AsyncGenerator<OverseerRunRow[]> {
    let after = ''
    for (;;) {
      const rows = await runsAfter(this.db).all({ after, limit: pageSize })
      if (rows.length > 0) yield rows
      if (rows.length < pageSize) return
      after = rows[rows.length - 1]!.id
    }
  }

  /** The entries among `ids`, for the record builder. */
  async entriesByIds(ids: readonly string[]): Promise<OverseerEntryRow[]> {
    const out: OverseerEntryRow[] = []
    for (const chunk of chunksOf(ids)) {
      const size = inListSize(chunk.length)
      out.push(...(await entriesOfIds(this.db, size).all(inListValues(chunk, size, 'ids'))))
    }
    return out
  }

  /** Every entry, a page at a time in id order: the record builder's full stream. */
  async *entryPages(pageSize = 500): AsyncGenerator<OverseerEntryRow[]> {
    let after = ''
    for (;;) {
      const rows = await entriesAfter(this.db).all({ after, limit: pageSize })
      if (rows.length > 0) yield rows
      if (rows.length < pageSize) return
      after = rows[rows.length - 1]!.id
    }
  }

  async run(id: string): Promise<OverseerRunRow | undefined> {
    return await runOfId(this.db).get({ id })
  }

  /** The person's open run, the handover still to come included. */
  async openRun(owner: UserId): Promise<OverseerRunRow | undefined> {
    return await openRunOfOwner(this.db).get({ owner })
  }

  /** What the person's last run left for the next one. */
  async newestRun(owner: UserId): Promise<OverseerRunRow | undefined> {
    return (await newestRunOfOwner(this.db).get({ owner })) ?? undefined
  }

  async lastHandover(owner: UserId): Promise<OverseerRunRow | undefined> {
    return await lastHandoverOfOwner(this.db).get({ owner })
  }

  /** The run's newest entries in time order, at most `limit`. */
  async entries(
    run: Pick<OverseerRunRow, 'id' | 'ownerUserId'>,
    limit = OVERSEER_ENTRIES_CEILING,
  ): Promise<OverseerEntryRow[]> {
    const newest = await newestEntriesOfRun(this.db).all({
      runId: run.id,
      owner: run.ownerUserId,
      limit: Math.min(OVERSEER_ENTRIES_CEILING, Math.max(1, Math.trunc(limit))),
    })
    return newest.reverse()
  }

  /** The run's entries that wait for the person, oldest first. */
  async openItems(run: Pick<OverseerRunRow, 'id' | 'ownerUserId'>): Promise<OverseerEntryRow[]> {
    return await openItemsOfRun(this.db).all({ runId: run.id, owner: run.ownerUserId })
  }

  /** The person's open run, opened now if they have none. Drops the runs past the number kept. */
  async openOrGetRun(
    owner: UserId,
    at: string,
    unique: string = crypto.randomUUID(),
  ): Promise<OverseerRunRow> {
    return await this.write(async () => {
      const open = await openRunOfOwner(this.db).get({ owner })
      if (open !== undefined) return open
      const [run] = await insertRun(this.db).all({
        id: overseerId(at, unique),
        owner,
        startedAt: at,
      })
      if (run === undefined) throw new Error('the overseer run was not written')
      for (const { id } of await runsPastKept(this.db).all({ owner })) await this.deleteRun(id)
      return run
    })
  }

  /** The open run's next session; undefined once the run is ending or over. */
  async startSession(
    id: string,
    sessionId: SessionId,
    at: string,
  ): Promise<OverseerRunRow | undefined> {
    const [run] = await this.write(
      async () => await setRunSession(this.db).all({ id, sessionId, at }),
    )
    return run
  }

  /** The person is back: the session's rights end here. Undefined when it was asked already. */
  async askHandover(id: string, at: string): Promise<OverseerRunRow | undefined> {
    const [run] = await this.write(async () => await setHandoverAsked(this.db).all({ id, at }))
    return run
  }

  /** The run's handover; undefined when it has one, or is over. */
  async writeHandover(
    id: string,
    handover: string,
    source: OverseerHandoverSource,
  ): Promise<OverseerRunRow | undefined> {
    const [run] = await this.write(
      async () => await setHandover(this.db).all({ id, handover, source }),
    )
    return run
  }

  /** Close the run. Undefined when it is closed. */
  async endRun(id: string, at: string): Promise<OverseerRunRow | undefined> {
    const [run] = await this.write(async () => await setRunEnded(this.db).all({ id, at }))
    return run
  }

  /** Append one entry to a run. */
  async append(
    run: Pick<OverseerRunRow, 'id' | 'ownerUserId'>,
    entry: NewOverseerEntry,
    at: string,
    unique: string = crypto.randomUUID(),
  ): Promise<OverseerEntryRow> {
    const [stored] = await this.write(
      async () =>
        await insertEntry(this.db).all({
          id: overseerId(at, unique),
          runId: run.id,
          owner: run.ownerUserId,
          kind: entry.kind,
          body: entry.body,
          createdAt: at,
          sessionId: entry.sessionId ?? null,
          issueId: entry.issueId ?? null,
          promptId: entry.promptId ?? null,
          needs: entry.needs ?? null,
          why: entry.why ?? null,
          optionsJson: entry.options?.length ? JSON.stringify(entry.options) : null,
          state: entry.state ?? null,
        }),
    )
    if (stored === undefined) throw new Error('the overseer entry was not written')
    return stored
  }

  /** Settle an entry that waits for the person; undefined when it does not wait. */
  async settle(
    id: string,
    outcome: { state: Exclude<OverseerEntryState, 'open'>; answer?: string | null; at: string },
  ): Promise<OverseerEntryRow | undefined> {
    const [stored] = await this.write(
      async () =>
        await settleOpenEntry(this.db).all({
          id,
          state: outcome.state,
          answer: outcome.answer ?? null,
          at: outcome.at,
        }),
    )
    return stored
  }

  /** An open entry is answered another way now, or in its session only. */
  async setWayToAnswer(
    id: string,
    way: { readonly needs: string; readonly options: readonly string[] | null },
  ): Promise<void> {
    const optionsJson = way.options?.length ? JSON.stringify(way.options) : null
    await this.write(
      async () => await setWayToAnswer(this.db).all({ id, needs: way.needs, optionsJson }),
    )
  }

  /** Raise an open held entry to blocked; undefined when it is not one. */
  async raise(id: string): Promise<OverseerEntryRow | undefined> {
    const [stored] = await this.write(async () => await raiseHeldEntry(this.db).all({ id }))
    return stored
  }

  /** A removed member's runs go with them, and with an open one its session's rights. */
  async deleteOwner(owner: UserId): Promise<void> {
    await this.write(async () => {
      for (const { id } of await runIdsOfOwner(this.db).all({ owner })) await this.deleteRun(id)
    })
  }

  private async deleteRun(id: string): Promise<void> {
    await deleteEntriesOfRun(this.db).all({ runId: id })
    await deleteRunOfId(this.db).all({ id })
  }
}

function* chunksOf(ids: readonly string[]): Generator<string[]> {
  const unique = [...new Set(ids)]
  for (let at = 0; at < unique.length; at += 500) yield unique.slice(at, at + 500)
}
