// workspace-scoped (POD-6959)
/**
 * WHAT MONITORS MATCHED, AT REST (POD-155): `monitor_notices`, one row per monitor and occurrence.
 * The monitors themselves are the `subscriptions` rows (`store/events.ts`). Not synced, so no write
 * here is captured. `modules/monitors/` decides what is written and what is sent.
 */
import type { IssueId, SessionId, UserId } from '@podium/model'
import { and, asc, count, desc, eq, gt, inArray, lt, lte, min, notLike, sql } from 'drizzle-orm'
import type { monitorNotices } from '../migrations/schema'
import type { StoreTables, WorkspaceDb, WorkspaceQueries } from './executor/sync-drizzle'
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

export type MonitorNoticeState = 'pending' | 'sent' | 'dropped'

export interface MonitorNoticeRow
  extends Omit<typeof monitorNotices.$inferSelect, 'workspaceId' | 'state' | 'subscriberKind'> {
  readonly subscriberKind: 'session' | 'issue'
  readonly state: MonitorNoticeState
}

export interface NewMonitorNotice {
  readonly monitorId: string
  readonly occurrence: string
  readonly subscriberKind: 'session' | 'issue'
  readonly subscriberId: string
  readonly event: string
  readonly text: string
  readonly privateToUserId: UserId | null
  readonly sessionId: SessionId | null
  readonly issueId: IssueId | null
  readonly causedBySessionId: SessionId | null
  readonly at: string
  readonly createdAt: string
  readonly dueAt: string
  readonly hourly: boolean
}

const SETTLED: MonitorNoticeState[] = ['sent', 'dropped']

const subscriberIs = (t: StoreTables) =>
  eq(t.monitorNotices.subscriberId, param(t.monitorNotices.subscriberId, 'subscriber'))
const monitorIs = (t: StoreTables) =>
  eq(t.monitorNotices.monitorId, param(t.monitorNotices.monitorId, 'monitor'))
const isPending = (t: StoreTables) => eq(t.monitorNotices.state, 'pending')

const insertNotice = prepared((db, t) =>
  db
    .insert(t.monitorNotices)
    .values({
      workspaceId: WORKSPACE,
      monitorId: sql.placeholder('monitorId'),
      occurrence: sql.placeholder('occurrence'),
      subscriberKind: sql.placeholder('subscriberKind'),
      subscriberId: sql.placeholder('subscriberId'),
      event: sql.placeholder('event'),
      text: sql.placeholder('text'),
      privateToUserId: sql.placeholder('privateToUserId'),
      sessionId: sql.placeholder('sessionId'),
      issueId: sql.placeholder('issueId'),
      causedBySessionId: sql.placeholder('causedBySessionId'),
      at: sql.placeholder('at'),
      createdAt: sql.placeholder('createdAt'),
      dueAt: sql.placeholder('dueAt'),
      hourly: sql.placeholder('hourly'),
      state: 'pending',
    })
    .onConflictDoNothing()
    .prepare(),
)

/** The occurrence of a sample notice (`podium monitor test`): not something that happened. */
export const TEST_OCCURRENCE = 'test:'

/** Each monitor's waiting notices, as the time the first of them is due, for these subscribers. */
const windowsOf = preparedFamily((db, t, size: number) =>
  db
    .select({ monitorId: t.monitorNotices.monitorId, dueAt: min(t.monitorNotices.dueAt) })
    .from(t.monitorNotices)
    .where(
      inWorkspace(
        t.monitorNotices,
        inListOf(t.monitorNotices.subscriberId, size, 'subscribers'),
        isPending(t),
        notLike(t.monitorNotices.occurrence, `${TEST_OCCURRENCE}%`),
      ),
    )
    .groupBy(t.monitorNotices.monitorId)
    .prepare(),
)

const countsSince = preparedFamily((db, t, size: number) =>
  db
    .select({ monitorId: t.monitorNotices.monitorId, notices: count() })
    .from(t.monitorNotices)
    .where(
      inWorkspace(
        t.monitorNotices,
        inListOf(t.monitorNotices.monitorId, size, 'monitors'),
        gt(t.monitorNotices.createdAt, param(t.monitorNotices.createdAt, 'since')),
      ),
    )
    .groupBy(t.monitorNotices.monitorId)
    .prepare(),
)

const dueOf = prepared((db, t) =>
  db
    .select()
    .from(t.monitorNotices)
    .where(
      inWorkspace(
        t.monitorNotices,
        subscriberIs(t),
        isPending(t),
        lte(t.monitorNotices.dueAt, param(t.monitorNotices.dueAt, 'now')),
      ),
    )
    .orderBy(asc(t.monitorNotices.dueAt))
    .limit(sql.placeholder('limit'))
    .prepare(),
)

/** When this subscriber's next waiting notice is due, or its oldest settled one was. */
const firstDue = preparedFamily((db, t, which: 'pending' | 'settled') =>
  db
    .select({ dueAt: min(t.monitorNotices.dueAt) })
    .from(t.monitorNotices)
    .where(
      inWorkspace(
        t.monitorNotices,
        subscriberIs(t),
        which === 'pending' ? isPending(t) : inArray(t.monitorNotices.state, SETTLED),
      ),
    )
    .prepare(),
)

const settleThese = preparedFamily((db, t, size: number) =>
  db
    .update(t.monitorNotices)
    .set({ state: sql.placeholder('state') })
    .where(
      inWorkspace(
        t.monitorNotices,
        monitorIs(t),
        inListOf(t.monitorNotices.occurrence, size, 'occurrences'),
      ),
    )
    .prepare(),
)

const deleteSettled = prepared((db, t) =>
  db
    .delete(t.monitorNotices)
    .where(
      inWorkspace(
        t.monitorNotices,
        and(
          subscriberIs(t),
          inArray(t.monitorNotices.state, SETTLED),
          lt(t.monitorNotices.dueAt, param(t.monitorNotices.dueAt, 'before')),
        ),
      ),
    )
    .prepare(),
)

const deleteOfMonitor = prepared((db, t) =>
  db
    .delete(t.monitorNotices)
    .where(inWorkspace(t.monitorNotices, monitorIs(t)))
    .prepare(),
)

const recentOfMonitor = prepared((db, t) =>
  db
    .select()
    .from(t.monitorNotices)
    .where(inWorkspace(t.monitorNotices, monitorIs(t)))
    .orderBy(desc(t.monitorNotices.createdAt))
    .limit(sql.placeholder('limit'))
    .prepare(),
)

const rowOf = ({
  workspaceId: _,
  ...row
}: typeof monitorNotices.$inferSelect): MonitorNoticeRow => ({
  ...row,
  subscriberKind: row.subscriberKind as MonitorNoticeRow['subscriberKind'],
  state: row.state as MonitorNoticeState,
})

export class MonitorNoticesRepository {
  private readonly scope: WorkspaceDb

  constructor(queries: WorkspaceQueries) {
    this.scope = queries.db
  }

  /** Resolved on every access so ambient transaction routing applies. */
  private get db(): WorkspaceDb {
    return this.scope
  }

  /** Save what a monitor matched; false when this occurrence was already saved for it. */
  async add(notice: NewMonitorNotice): Promise<boolean> {
    return (await insertNotice(this.db).run({ ...notice })).changes > 0
  }

  /** When each monitor with waiting notices sends them, for these subscribers' monitors. */
  async windows(subscriberIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(subscriberIds)]
    if (ids.length === 0) return new Map()
    const size = inListSize(ids.length)
    const rows = await windowsOf(this.db, size).all(inListValues(ids, size, 'subscribers'))
    return new Map(rows.flatMap((r) => (r.dueAt === null ? [] : [[r.monitorId, r.dueAt]])))
  }

  /** How many notices each of these monitors has had since then. */
  async countsSince(monitorIds: readonly string[], since: string): Promise<Map<string, number>> {
    const ids = [...new Set(monitorIds)]
    if (ids.length === 0) return new Map()
    const size = inListSize(ids.length)
    const values = { ...inListValues(ids, size, 'monitors'), since }
    const rows = await countsSince(this.db, size).all(values)
    return new Map(rows.map((r) => [r.monitorId, r.notices]))
  }

  /** What is due for a subscriber, first due first. */
  async due(subscriberId: string, now: string, limit: number): Promise<MonitorNoticeRow[]> {
    return (await dueOf(this.db).all({ subscriber: subscriberId, now, limit })).map(rowOf)
  }

  async nextDue(subscriberId: string): Promise<string | undefined> {
    return (
      (await firstDue(this.db, 'pending').get({ subscriber: subscriberId }))?.dueAt ?? undefined
    )
  }

  async oldestSettled(subscriberId: string): Promise<string | undefined> {
    return (
      (await firstDue(this.db, 'settled').get({ subscriber: subscriberId }))?.dueAt ?? undefined
    )
  }

  async settle(
    monitorId: string,
    occurrences: readonly string[],
    state: Exclude<MonitorNoticeState, 'pending'>,
  ): Promise<void> {
    if (occurrences.length === 0) return
    const size = inListSize(occurrences.length)
    await settleThese(this.db, size).run({
      ...inListValues(occurrences, size, 'occurrences'),
      monitor: monitorId,
      state,
    })
  }

  /** Remove a subscriber's settled notices that were due before then. */
  async prune(subscriberId: string, before: string): Promise<void> {
    await deleteSettled(this.db).run({ subscriber: subscriberId, before })
  }

  async removeOfMonitor(monitorId: string): Promise<void> {
    await deleteOfMonitor(this.db).run({ monitor: monitorId })
  }

  /** A monitor's newest notices, newest first. */
  async recent(monitorId: string, limit: number): Promise<MonitorNoticeRow[]> {
    return (await recentOfMonitor(this.db).all({ monitor: monitorId, limit })).map(rowOf)
  }
}
