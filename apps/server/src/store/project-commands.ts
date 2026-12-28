// workspace-scoped (POD-6959)
/**
 * ONE PERSON'S SAY OVER A PROJECT'S COMMANDS (POD-18): the exact contents they approved, by hash,
 * and their own commands laid over the committed file. EVERY METHOD TAKES THE PERSON: nobody's
 * approval is ever read for another. Who may call {@link approve} is decided by its caller
 * (`modules/issues/worktree-setup-command.ts`): a signed-in person, never an agent.
 */
import type { RepoId, UserId } from '@podium/model'
import {
  ApprovedScripts,
  PROJECT_APPROVALS_MAX,
  PROJECT_APPROVED_SCRIPTS_MAX,
  PROJECT_APPROVED_SCRIPTS_MAX_BYTES,
  type ProjectCommandsGrant,
  ProjectCommandsOverrides,
} from '@podium/protocol'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreTables, WorkspaceDb, WorkspaceQueries } from './executor/sync-drizzle'
import { inWorkspace, param, prepared, WORKSPACE } from './executor/sync-drizzle'

const P = (name: string) => sql.placeholder(name)

const approvalsOf = (t: StoreTables) =>
  inWorkspace(
    t.projectCommandApprovals,
    eq(t.projectCommandApprovals.userId, param(t.projectCommandApprovals.userId, 'userId')),
    eq(t.projectCommandApprovals.repoId, param(t.projectCommandApprovals.repoId, 'repoId')),
  )
const overridesOf = (t: StoreTables) =>
  inWorkspace(
    t.projectCommandOverrides,
    eq(t.projectCommandOverrides.userId, param(t.projectCommandOverrides.userId, 'userId')),
    eq(t.projectCommandOverrides.repoId, param(t.projectCommandOverrides.repoId, 'repoId')),
  )

const approvedHashes = prepared((db, t) =>
  db
    .select({
      hash: t.projectCommandApprovals.hash,
      approvedAt: t.projectCommandApprovals.approvedAt,
      scripts: t.projectCommandApprovals.scripts,
    })
    .from(t.projectCommandApprovals)
    .where(approvalsOf(t))
    .prepare(),
)

const insertApproval = prepared((db, t) =>
  db
    .insert(t.projectCommandApprovals)
    .values({
      workspaceId: WORKSPACE,
      userId: P('userId'),
      repoId: P('repoId'),
      hash: P('hash'),
      approvedAt: P('approvedAt'),
      scripts: P('scripts'),
    })
    .onConflictDoNothing()
    .prepare(),
)

const deleteApproval = prepared((db, t) =>
  db
    .delete(t.projectCommandApprovals)
    .where(
      and(
        approvalsOf(t),
        eq(t.projectCommandApprovals.hash, param(t.projectCommandApprovals.hash, 'hash')),
      ),
    )
    .prepare(),
)

const deleteApprovals = prepared((db, t) =>
  db.delete(t.projectCommandApprovals).where(approvalsOf(t)).prepare(),
)

const storedOverrides = prepared((db, t) =>
  db
    .select({ overrides: t.projectCommandOverrides.overrides })
    .from(t.projectCommandOverrides)
    .where(overridesOf(t))
    .prepare(),
)

const upsertOverrides = prepared((db, t) =>
  db
    .insert(t.projectCommandOverrides)
    .values({
      workspaceId: WORKSPACE,
      userId: P('userId'),
      repoId: P('repoId'),
      overrides: P('overrides'),
      updatedAt: P('updatedAt'),
    })
    .onConflictDoUpdate({
      target: [
        t.projectCommandOverrides.workspaceId,
        t.projectCommandOverrides.userId,
        t.projectCommandOverrides.repoId,
      ],
      set: { overrides: P('overrides'), updatedAt: P('updatedAt') },
    })
    .prepare(),
)

const deleteOverrides = prepared((db, t) =>
  db.delete(t.projectCommandOverrides).where(overridesOf(t)).prepare(),
)

export class ProjectCommandsRepository {
  private readonly scope: WorkspaceDb

  constructor(queries: WorkspaceQueries) {
    this.scope = queries.db
  }

  protected get db(): WorkspaceDb {
    return this.scope
  }

  /** The person's approvals, the newest first. All are read ({@link approve} keeps them few). */
  private async approved(
    userId: UserId,
    repoId: RepoId,
  ): Promise<{ hash: string; scripts: string | null }[]> {
    const rows = await approvedHashes(this.db).all({ userId, repoId })
    const key = (row: { hash: string; approvedAt: string }) => `${row.approvedAt} ${row.hash}`
    return rows.sort((a, b) => (key(a) < key(b) ? 1 : -1))
  }

  /** What a machine is told of the person's say over this project. */
  async grant(userId: UserId, repoId: RepoId): Promise<ProjectCommandsGrant> {
    const [approved, overrides] = [
      await this.approved(userId, repoId),
      await this.overrides(userId, repoId),
    ]
    const scripts: ApprovedScripts[] = []
    let bytes = 0
    for (const row of approved) {
      if (row.scripts === null) continue
      bytes += Buffer.byteLength(row.scripts)
      if (bytes > PROJECT_APPROVED_SCRIPTS_MAX_BYTES) break
      const parsed = ApprovedScripts.safeParse(JSON.parse(row.scripts))
      if (parsed.success) scripts.push(parsed.data)
      if (scripts.length === PROJECT_APPROVED_SCRIPTS_MAX) break
    }
    return {
      approved: approved.slice(0, PROJECT_APPROVALS_MAX).map((row) => row.hash),
      ...(scripts.length ? { scripts } : {}),
      ...(overrides ? { overrides } : {}),
    }
  }

  /** The person allows this exact content for the project. The newest 200 are kept. */
  async approve(
    userId: UserId,
    repoId: RepoId,
    hash: string,
    approvedAt: string,
    scripts?: ApprovedScripts,
  ): Promise<void> {
    await insertApproval(this.db).run({
      userId,
      repoId,
      hash,
      approvedAt,
      scripts: scripts ? JSON.stringify(scripts) : null,
    })
    const hashes = await this.approved(userId, repoId)
    // One is added at a time, so at most one is over.
    const oldest = hashes.length > PROJECT_APPROVALS_MAX ? hashes.at(-1)?.hash : undefined
    if (oldest) await deleteApproval(this.db).run({ userId, repoId, hash: oldest })
  }

  /** The person takes back every approval for the project. */
  async forgetApprovals(userId: UserId, repoId: RepoId): Promise<void> {
    await deleteApprovals(this.db).run({ userId, repoId })
  }

  async overrides(userId: UserId, repoId: RepoId): Promise<ProjectCommandsOverrides | undefined> {
    const row = await storedOverrides(this.db).get({ userId, repoId })
    if (!row) return undefined
    const parsed = ProjectCommandsOverrides.safeParse(JSON.parse(row.overrides))
    // Only a parsed value is stored (`setOverrides`).
    return parsed.success ? parsed.data : undefined
  }

  /** `null` or an empty value removes the person's overrides. */
  async setOverrides(
    userId: UserId,
    repoId: RepoId,
    overrides: ProjectCommandsOverrides | null,
    updatedAt: string,
  ): Promise<void> {
    if (overrides === null || Object.keys(overrides).length === 0) {
      await deleteOverrides(this.db).run({ userId, repoId })
      return
    }
    await upsertOverrides(this.db).run({
      userId,
      repoId,
      overrides: JSON.stringify(overrides),
      updatedAt,
    })
  }
}
