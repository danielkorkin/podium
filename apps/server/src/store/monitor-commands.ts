// workspace-scoped (POD-6959)
/**
 * THE COMMANDS OF MONITORS, AT REST (POD-161): `monitor_commands`, what each `command.*` monitor runs
 * and how its last run went, and `monitor_command_approvals`, the exact contents a person allows.
 * EVERY METHOD ON APPROVALS TAKES THE PERSON: nobody's approval is read for another. Who may
 * {@link MonitorCommandsRepository.approve} is decided by its one caller, the approval broker's run
 * of a request the server filed. Not synced, so no write here is captured.
 */
import type { UserId } from '@podium/model'
import { count, desc, eq, sql } from 'drizzle-orm'
import type { monitorCommandApprovals, monitorCommands } from '../migrations/schema'
import type { StoreTables, WorkspaceDb, WorkspaceQueries } from './executor/sync-drizzle'
import { inWorkspace, param, prepared, WORKSPACE } from './executor/sync-drizzle'

export type MonitorCommandRow = Omit<typeof monitorCommands.$inferSelect, 'workspaceId'>

/** What a person approves: this machine, folder, command and interval, and no other. */
export type MonitorCommandContent = Pick<
  MonitorCommandRow,
  'machineId' | 'folder' | 'command' | 'everyMs' | 'hash'
>

/** One content a person allows, and since when. */
export type MonitorCommandApproval = Omit<
  typeof monitorCommandApprovals.$inferSelect,
  'workspaceId' | 'userId'
>

/** What a run or a request changes. The content is never changed. */
export type MonitorCommandProgress = Pick<
  MonitorCommandRow,
  | 'requestId'
  | 'commandId'
  | 'nextAt'
  | 'resultHash'
  | 'matched'
  | 'failures'
  | 'outcome'
  | 'output'
  | 'ranAt'
>

const P = (name: string) => sql.placeholder(name)

const monitorIs = (t: StoreTables) =>
  inWorkspace(
    t.monitorCommands,
    eq(t.monitorCommands.monitorId, param(t.monitorCommands.monitorId, 'monitorId')),
  )

const commandOf = prepared((db, t) =>
  db.select().from(t.monitorCommands).where(monitorIs(t)).prepare(),
)

const insertCommand = prepared((db, t) =>
  db
    .insert(t.monitorCommands)
    .values({
      workspaceId: WORKSPACE,
      monitorId: P('monitorId'),
      userId: P('userId'),
      machineId: P('machineId'),
      folder: P('folder'),
      command: P('command'),
      everyMs: P('everyMs'),
      hash: P('hash'),
    })
    .prepare(),
)

const updateProgress = prepared((db, t) =>
  db
    .update(t.monitorCommands)
    .set({
      requestId: P('requestId'),
      commandId: P('commandId'),
      nextAt: P('nextAt'),
      resultHash: P('resultHash'),
      matched: P('matched'),
      failures: P('failures'),
      outcome: P('outcome'),
      output: P('output'),
      ranAt: P('ranAt'),
    })
    .where(monitorIs(t))
    .prepare(),
)

const monitorsOfContent = prepared((db, t) =>
  db
    .select({ monitorId: t.monitorCommands.monitorId })
    .from(t.monitorCommands)
    .where(
      inWorkspace(
        t.monitorCommands,
        eq(t.monitorCommands.userId, param(t.monitorCommands.userId, 'userId')),
        eq(t.monitorCommands.hash, param(t.monitorCommands.hash, 'hash')),
      ),
    )
    .prepare(),
)

const approvalOf = prepared((db, t) =>
  db
    .select({ approvedAt: t.monitorCommandApprovals.approvedAt })
    .from(t.monitorCommandApprovals)
    .where(
      inWorkspace(
        t.monitorCommandApprovals,
        eq(t.monitorCommandApprovals.userId, param(t.monitorCommandApprovals.userId, 'userId')),
        eq(t.monitorCommandApprovals.hash, param(t.monitorCommandApprovals.hash, 'hash')),
      ),
    )
    .prepare(),
)

const approvalsOfPerson = prepared((db, t) =>
  db
    .select({
      hash: t.monitorCommandApprovals.hash,
      machineId: t.monitorCommandApprovals.machineId,
      folder: t.monitorCommandApprovals.folder,
      command: t.monitorCommandApprovals.command,
      everyMs: t.monitorCommandApprovals.everyMs,
      approvedAt: t.monitorCommandApprovals.approvedAt,
    })
    .from(t.monitorCommandApprovals)
    .where(
      inWorkspace(
        t.monitorCommandApprovals,
        eq(t.monitorCommandApprovals.userId, param(t.monitorCommandApprovals.userId, 'userId')),
      ),
    )
    .orderBy(desc(t.monitorCommandApprovals.approvedAt), t.monitorCommandApprovals.hash)
    .prepare(),
)

const countsOfPerson = prepared((db, t) =>
  db
    .select({ hash: t.monitorCommands.hash, monitors: count() })
    .from(t.monitorCommands)
    .where(
      inWorkspace(
        t.monitorCommands,
        eq(t.monitorCommands.userId, param(t.monitorCommands.userId, 'userId')),
      ),
    )
    .groupBy(t.monitorCommands.hash)
    .prepare(),
)

const insertApproval = prepared((db, t) =>
  db
    .insert(t.monitorCommandApprovals)
    .values({
      workspaceId: WORKSPACE,
      userId: P('userId'),
      hash: P('hash'),
      machineId: P('machineId'),
      folder: P('folder'),
      command: P('command'),
      everyMs: P('everyMs'),
      approvedAt: P('approvedAt'),
    })
    .onConflictDoNothing()
    .prepare(),
)

const deleteApproval = prepared((db, t) =>
  db
    .delete(t.monitorCommandApprovals)
    .where(
      inWorkspace(
        t.monitorCommandApprovals,
        eq(t.monitorCommandApprovals.userId, param(t.monitorCommandApprovals.userId, 'userId')),
        eq(t.monitorCommandApprovals.hash, param(t.monitorCommandApprovals.hash, 'hash')),
      ),
    )
    .returning({ hash: t.monitorCommandApprovals.hash })
    .prepare(),
)

export class MonitorCommandsRepository {
  private readonly scope: WorkspaceDb

  constructor(queries: WorkspaceQueries) {
    this.scope = queries.db
  }

  /** Resolved on every access so ambient transaction routing applies. */
  private get db(): WorkspaceDb {
    return this.scope
  }

  async get(monitorId: string): Promise<MonitorCommandRow | undefined> {
    const row = await commandOf(this.db).get({ monitorId })
    if (!row) return undefined
    const { workspaceId: _, ...command } = row
    return command
  }

  async add(
    row: MonitorCommandContent & Pick<MonitorCommandRow, 'monitorId' | 'userId'>,
  ): Promise<void> {
    const { monitorId, userId, machineId, folder, command, everyMs, hash } = row
    await insertCommand(this.db).run({
      monitorId,
      userId,
      machineId,
      folder,
      command,
      everyMs,
      hash,
    })
  }

  async save(monitorId: string, progress: MonitorCommandProgress): Promise<void> {
    const { requestId, commandId, nextAt, resultHash, matched } = progress
    const { failures, outcome, output, ranAt } = progress
    await updateProgress(this.db).run({
      monitorId,
      requestId,
      commandId,
      nextAt,
      resultHash,
      matched,
      failures,
      outcome,
      output,
      ranAt,
    })
  }

  /** The person's monitors that run exactly this. */
  async monitorsOf(userId: UserId, hash: string): Promise<string[]> {
    return (await monitorsOfContent(this.db).all({ userId, hash })).map((row) => row.monitorId)
  }

  async isApproved(userId: UserId, hash: string): Promise<boolean> {
    return (await approvalOf(this.db).get({ userId, hash })) !== undefined
  }

  /** Everything the person allows, newest first. */
  async approvalsOf(userId: UserId): Promise<MonitorCommandApproval[]> {
    return await approvalsOfPerson(this.db).all({ userId })
  }

  /** How many of the person's monitors run each content. */
  async countsByContent(userId: UserId): Promise<ReadonlyMap<string, number>> {
    const rows = await countsOfPerson(this.db).all({ userId })
    return new Map(rows.map((row) => [row.hash, Number(row.monitors)]))
  }

  /** The person no longer allows this content; `false` when they did not. */
  async revoke(userId: UserId, hash: string): Promise<boolean> {
    return (await deleteApproval(this.db).get({ userId, hash })) !== undefined
  }

  /** The person allows exactly this content. */
  async approve(userId: UserId, content: MonitorCommandContent, approvedAt: string): Promise<void> {
    const { machineId, folder, command, everyMs, hash } = content
    await insertApproval(this.db).run({
      userId,
      hash,
      machineId,
      folder,
      command,
      everyMs,
      approvedAt,
    })
  }
}
