// workspace-scoped (POD-6959)
/**
 * THE LAST TEST RUN OF EACH ISSUE'S WORKTREE, AT REST (POD-13), synced as the record
 * `issueTestState`. Kept beside the command's record because that one is pruned and can be put
 * away. `modules/issues/test-state.ts` decides; every write here runs inside its change-log commit.
 */
import { type IssueId, IssueTestRun, type IssueTestState } from '@podium/model'
import type { WriteScope } from '@podium/sync'
import { eq, sql } from 'drizzle-orm'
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
  WORKSPACE,
} from './executor/sync-drizzle'

const columns = (t: StoreTables) => ({
  id: t.issueTestStates.issueId,
  run: t.issueTestStates.runJson,
  stale: t.issueTestStates.stale,
  updatedAt: t.issueTestStates.updatedAt,
})

const ofIssues = preparedFamily((db, t, size: number) =>
  db
    .select(columns(t))
    .from(t.issueTestStates)
    .where(inWorkspace(t.issueTestStates, inListOf(t.issueTestStates.issueId, size)))
    .prepare(),
)

/** Every issue's state, for the record's full stream. */
const allStates = prepared((db, t) =>
  db.select(columns(t)).from(t.issueTestStates).where(inWorkspace(t.issueTestStates)).prepare(),
)

const save = prepared((db, t) =>
  captureWrite(
    db
      .insert(t.issueTestStates)
      .values({
        workspaceId: WORKSPACE,
        issueId: sql.placeholder('id'),
        runJson: sql.placeholder('run'),
        stale: sql.placeholder('stale'),
        updatedAt: sql.placeholder('at'),
      })
      .onConflictDoUpdate({
        target: [t.issueTestStates.workspaceId, t.issueTestStates.issueId],
        set: {
          runJson: sql`excluded.run_json`,
          stale: sql`excluded.stale`,
          updatedAt: sql`excluded.updated_at`,
        },
      }),
  ).prepare(),
)

const remove = prepared((db, t) =>
  captureWrite(
    db
      .delete(t.issueTestStates)
      .where(
        inWorkspace(
          t.issueTestStates,
          eq(t.issueTestStates.issueId, param(t.issueTestStates.issueId, 'id')),
        ),
      ),
  ).prepare(),
)

function stateOf(row: {
  id: IssueId
  run: string | null
  stale: boolean
  updatedAt: string
}): IssueTestState {
  // A run of a shape this build does not read is no result: "not run", never a guess.
  const run = row.run === null ? undefined : IssueTestRun.safeParse(JSON.parse(row.run))
  return {
    id: row.id,
    ...(run?.success ? { run: run.data } : {}),
    ...(run?.success && row.stale ? { stale: true } : {}),
    updatedAt: row.updatedAt,
  }
}

export class IssueTestsRepository {
  private readonly db: WorkspaceDb
  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
  }

  async ofIssues(ids: readonly string[]): Promise<IssueTestState[]> {
    if (ids.length === 0) return []
    const size = inListSize(ids.length)
    return (await ofIssues(this.db, size).all(inListValues(ids, size))).map(stateOf)
  }

  async get(id: string): Promise<IssueTestState | undefined> {
    return (await this.ofIssues([id]))[0]
  }

  async all(): Promise<IssueTestState[]> {
    return (await allStates(this.db).all({})).map(stateOf)
  }

  async save(_scope: WriteScope, state: IssueTestState): Promise<void> {
    await save(this.db).run({
      id: state.id,
      run: state.run ? JSON.stringify(state.run) : null,
      stale: state.stale === true,
      at: state.updatedAt,
    })
  }

  async remove(_scope: WriteScope, id: IssueId): Promise<void> {
    await remove(this.db).run({ id })
  }
}
