// workspace-scoped (POD-6959)
/**
 * WHICH ACTIVE ISSUES CHANGE THE SAME FILES, AT REST (POD-22).
 *
 * `issue_worktree_changes` holds what each active issue's worktree last reported; `issue_overlaps`
 * holds the pairs found in it, one row for each direction, synced as the record `issueOverlap`.
 * `modules/issues/worktree-overlaps.ts` compares and decides; every write here runs inside its
 * change-log commit.
 */
import {
  GitWorktreeChanges,
  type IssueId,
  IssueOverlapWire,
  type MachineId,
  type RepoId,
} from '@podium/model'
import type { WriteScope } from '@podium/sync'
import { and, eq, isNotNull, isNull, ne, not, sql } from 'drizzle-orm'
import { captureWrite } from '../sync/capture-pg'
import type { StoreTables, WorkspaceDb, WorkspaceQueries } from './executor/sync-drizzle'
import {
  inListOf,
  inListSize,
  inListValues,
  inWorkspace,
  param,
  prepared,
  preparedFamily,
  sameWorkspace,
  WORKSPACE,
} from './executor/sync-drizzle'

/** An active issue's reported changes, and where its worktree is. */
export interface ActiveWorktree {
  readonly issueId: IssueId
  readonly worktreePath: string
  readonly machineId: MachineId | null
  readonly changes: GitWorktreeChanges
  /** The changes as stored: equal text is the same report. */
  readonly stored: string
}

/** What a pair shares: the same for both of its directions. */
export type OverlapFacts = Pick<
  IssueOverlapWire,
  'files' | 'fileCount' | 'generatedCount' | 'merge' | 'cut'
>

const issueOfChanges = (t: StoreTables) =>
  and(
    sameWorkspace(t.issues, t.issueWorktreeChanges),
    eq(t.issues.id, t.issueWorktreeChanges.issueId),
  )

/** Still being worked on, in a worktree of its own: `hasActiveWorktree` in SQL. */
const active = (t: StoreTables) =>
  and(
    isNotNull(t.issues.worktreePath),
    isNull(t.issues.deletedAt),
    isNull(t.issues.landedAt),
    isNull(t.issues.closedReason),
    eq(t.issues.archived, false),
    ne(t.issues.stage, 'done'),
  )

const changesOf = prepared((db, t) =>
  db
    .select({
      changes: t.issueWorktreeChanges.changesJson,
      comparedAt: t.issueWorktreeChanges.comparedAt,
    })
    .from(t.issueWorktreeChanges)
    .where(
      inWorkspace(
        t.issueWorktreeChanges,
        eq(t.issueWorktreeChanges.issueId, param(t.issueWorktreeChanges.issueId, 'id')),
      ),
    )
    .prepare(),
)

const saveChanges = prepared((db, t) =>
  db
    .insert(t.issueWorktreeChanges)
    .values({
      workspaceId: WORKSPACE,
      issueId: sql.placeholder('id'),
      changesJson: sql.placeholder('changes'),
      updatedAt: sql.placeholder('at'),
      comparedAt: null,
    })
    .onConflictDoUpdate({
      target: [t.issueWorktreeChanges.workspaceId, t.issueWorktreeChanges.issueId],
      set: {
        changesJson: sql`excluded.changes_json`,
        updatedAt: sql`excluded.updated_at`,
        comparedAt: null,
      },
    })
    .prepare(),
)

const markCompared = prepared((db, t) =>
  db
    .update(t.issueWorktreeChanges)
    .set({ comparedAt: sql.placeholder('at') })
    .where(
      inWorkspace(
        t.issueWorktreeChanges,
        eq(t.issueWorktreeChanges.issueId, param(t.issueWorktreeChanges.issueId, 'id')),
      ),
    )
    .prepare(),
)

/** One row per active issue with a report: a few dozen, so the repository filters them. */
const activeOfRepo = prepared((db, t) =>
  db
    .select({
      issueId: t.issueWorktreeChanges.issueId,
      stored: t.issueWorktreeChanges.changesJson,
      worktreePath: t.issues.worktreePath,
      machineId: t.issues.machineId,
    })
    .from(t.issueWorktreeChanges)
    .innerJoin(t.issues, issueOfChanges(t))
    .where(
      inWorkspace(
        t.issueWorktreeChanges,
        eq(t.issues.repoId, param(t.issues.repoId, 'repoId')),
        active(t),
      ),
    )
    .prepare(),
)

/** The issues with a report that are no longer active: of some ids, or (0) of all. */
const endedIssues = preparedFamily((db, t, size: number) =>
  db
    .select({ id: t.issueWorktreeChanges.issueId })
    .from(t.issueWorktreeChanges)
    .innerJoin(t.issues, issueOfChanges(t))
    .where(
      inWorkspace(
        t.issueWorktreeChanges,
        size === 0 ? undefined : inListOf(t.issueWorktreeChanges.issueId, size),
        not(active(t) as NonNullable<ReturnType<typeof active>>),
      ),
    )
    .prepare(),
)

const deleteChanges = prepared((db, t) =>
  db
    .delete(t.issueWorktreeChanges)
    .where(
      inWorkspace(
        t.issueWorktreeChanges,
        eq(t.issueWorktreeChanges.issueId, param(t.issueWorktreeChanges.issueId, 'id')),
      ),
    )
    .prepare(),
)

const OVERLAP = (t: StoreTables) => ({
  issueId: t.issueOverlaps.issueId,
  otherIssueId: t.issueOverlaps.otherIssueId,
  files: t.issueOverlaps.filesJson,
  fileCount: t.issueOverlaps.fileCount,
  generatedCount: t.issueOverlaps.generatedCount,
  merge: t.issueOverlaps.merge,
  cut: t.issueOverlaps.cut,
  updatedAt: t.issueOverlaps.updatedAt,
})

const overlapsOfIssues = preparedFamily((db, t, size: number) =>
  db
    .select(OVERLAP(t))
    .from(t.issueOverlaps)
    .where(inWorkspace(t.issueOverlaps, inListOf(t.issueOverlaps.issueId, size)))
    .prepare(),
)

/** Every pair of active issues that share files, for the record's full stream. */
const allOverlaps = prepared((db, t) =>
  db.select(OVERLAP(t)).from(t.issueOverlaps).where(inWorkspace(t.issueOverlaps)).prepare(),
)

/** An unchanged pair is not written again. JSON compares as text on both engines. */
const saveOverlap = prepared((db, t) =>
  captureWrite(
    db
      .insert(t.issueOverlaps)
      .values({
        workspaceId: WORKSPACE,
        issueId: sql.placeholder('issueId'),
        otherIssueId: sql.placeholder('otherIssueId'),
        filesJson: sql.placeholder('files'),
        fileCount: sql.placeholder('fileCount'),
        generatedCount: sql.placeholder('generatedCount'),
        merge: sql.placeholder('merge'),
        cut: sql.placeholder('cut'),
        updatedAt: sql.placeholder('at'),
      })
      .onConflictDoUpdate({
        target: [
          t.issueOverlaps.workspaceId,
          t.issueOverlaps.issueId,
          t.issueOverlaps.otherIssueId,
        ],
        set: {
          filesJson: sql`excluded.files_json`,
          fileCount: sql`excluded.file_count`,
          generatedCount: sql`excluded.generated_count`,
          merge: sql`excluded.merge`,
          cut: sql`excluded.cut`,
          updatedAt: sql`excluded.updated_at`,
        },
        setWhere: sql`CAST(${t.issueOverlaps.filesJson} AS TEXT) <> CAST(excluded.files_json AS TEXT) OR ${t.issueOverlaps.fileCount} <> excluded.file_count OR ${t.issueOverlaps.generatedCount} <> excluded.generated_count OR ${t.issueOverlaps.merge} <> excluded.merge OR ${t.issueOverlaps.cut} <> excluded.cut`,
      }),
  ).prepare(),
)

const deleteOverlap = prepared((db, t) =>
  captureWrite(
    db
      .delete(t.issueOverlaps)
      .where(
        inWorkspace(
          t.issueOverlaps,
          eq(t.issueOverlaps.issueId, param(t.issueOverlaps.issueId, 'issueId')),
          eq(t.issueOverlaps.otherIssueId, param(t.issueOverlaps.otherIssueId, 'otherIssueId')),
        ),
      ),
  ).prepare(),
)

type StoredOverlap = Omit<IssueOverlapWire, 'files'> & { readonly files: string }

const overlapOf = (row: StoredOverlap): IssueOverlapWire =>
  IssueOverlapWire.parse({ ...row, files: JSON.parse(row.files) })

export class IssueOverlapsRepository {
  private readonly db: WorkspaceDb
  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
  }

  /** Keep what a worktree reported. False when that very report was already compared. */
  async saveChanges(
    _scope: WriteScope,
    id: IssueId,
    changes: GitWorktreeChanges,
    at: string,
  ): Promise<boolean> {
    const text = JSON.stringify(changes)
    const held = await changesOf(this.db).get({ id })
    if (held?.changes === text) return held.comparedAt === null
    await saveChanges(this.db).run({ id, changes: text, at })
    return true
  }

  async markCompared(_scope: WriteScope, id: IssueId, at: string): Promise<void> {
    await markCompared(this.db).run({ id, at })
  }

  /** The active issues of one repository that reported changes. */
  async activeInRepo(repoId: RepoId): Promise<ActiveWorktree[]> {
    return (await activeOfRepo(this.db).all({ repoId })).flatMap((row) =>
      row.worktreePath === null
        ? []
        : [
            {
              ...row,
              worktreePath: row.worktreePath,
              changes: GitWorktreeChanges.parse(JSON.parse(row.stored)),
            },
          ],
    )
  }

  /** Of these issues (or all), the ones that reported changes and are no longer active. */
  async ended(ids?: readonly string[]): Promise<IssueId[]> {
    if (ids === undefined) return (await endedIssues(this.db, 0).all({})).map((row) => row.id)
    if (ids.length === 0) return []
    const size = inListSize(ids.length)
    return (await endedIssues(this.db, size).all(inListValues(ids, size))).map((row) => row.id)
  }

  /** Forget an issue's report and every pair it is in. */
  async forget(scope: WriteScope, id: IssueId): Promise<void> {
    for (const { otherIssueId } of await this.ofIssues([id]))
      await this.removePair(scope, id, otherIssueId)
    await deleteChanges(this.db).run({ id })
  }

  async ofIssues(ids: readonly string[]): Promise<IssueOverlapWire[]> {
    if (ids.length === 0) return []
    const size = inListSize(ids.length)
    return (await overlapsOfIssues(this.db, size).all(inListValues(ids, size))).map(overlapOf)
  }

  async all(): Promise<IssueOverlapWire[]> {
    return (await allOverlaps(this.db).all({})).map(overlapOf)
  }

  async savePair(
    _scope: WriteScope,
    a: IssueId,
    b: IssueId,
    facts: OverlapFacts,
    at: string,
  ): Promise<void> {
    const { files, ...rest } = facts
    const row = { ...rest, files: JSON.stringify(files), at }
    await saveOverlap(this.db).run({ ...row, issueId: a, otherIssueId: b })
    await saveOverlap(this.db).run({ ...row, issueId: b, otherIssueId: a })
  }

  async removePair(_scope: WriteScope, a: IssueId, b: IssueId): Promise<void> {
    await deleteOverlap(this.db).run({ issueId: a, otherIssueId: b })
    await deleteOverlap(this.db).run({ issueId: b, otherIssueId: a })
  }
}
