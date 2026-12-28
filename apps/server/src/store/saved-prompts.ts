// workspace-scoped (POD-6959)
/**
 * SAVED PROMPTS: the `saved_prompts` table (POD-15). Rows only: who may write one, and how many
 * there may be, are `modules/saved-prompts/records.ts`'s.
 */
import type { RepoId, SavedPromptWire, UserId } from '@podium/model'
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm'
import type { savedPrompts } from '../migrations/schema'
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

const P = (name: string) => sql.placeholder(name)
/** The prompt as the writer saw it: a write that meets a newer one changes nothing. */
const asSeen = (t: StoreTables) =>
  and(
    eq(t.savedPrompts.id, param(t.savedPrompts.id, 'id')),
    eq(t.savedPrompts.revision, param(t.savedPrompts.revision, 'seen')),
  )

const promptsOfIds = preparedFamily((db, t, size: number) =>
  db
    .select()
    .from(t.savedPrompts)
    .where(inWorkspace(t.savedPrompts, inListOf(t.savedPrompts.id, size, 'ids')))
    .prepare(),
)

/** One page of every prompt, in id order: the record builder's full stream. */
const promptsAfter = prepared((db, t) =>
  db
    .select()
    .from(t.savedPrompts)
    .where(inWorkspace(t.savedPrompts, gt(t.savedPrompts.id, param(t.savedPrompts.id, 'after'))))
    .orderBy(t.savedPrompts.id)
    .limit(P('limit'))
    .prepare(),
)

const countOfOwner = prepared((db, t) =>
  db
    .select({ n: count() })
    .from(t.savedPrompts)
    .where(
      inWorkspace(
        t.savedPrompts,
        eq(t.savedPrompts.ownerUserId, param(t.savedPrompts.ownerUserId, 'owner')),
      ),
    )
    .prepare(),
)

const countOfRepo = prepared((db, t) =>
  db
    .select({ n: count() })
    .from(t.savedPrompts)
    .where(
      inWorkspace(
        t.savedPrompts,
        isNull(t.savedPrompts.ownerUserId),
        eq(t.savedPrompts.repoId, param(t.savedPrompts.repoId, 'repoId')),
      ),
    )
    .prepare(),
)

const insertPrompt = prepared((db, t) =>
  captureWrite(
    db.insert(t.savedPrompts).values({
      workspaceId: WORKSPACE,
      id: P('id'),
      ownerUserId: P('owner'),
      repoId: P('repoId'),
      name: P('name'),
      text: P('text'),
      revision: 1,
      createdBy: P('actor'),
      updatedBy: P('actor'),
      createdAt: P('now'),
      updatedAt: P('now'),
    }),
  ).prepare(),
)

const updatePrompt = prepared((db, t) =>
  captureWrite(
    db
      .update(t.savedPrompts)
      .set({
        name: P('name'),
        text: P('text'),
        revision: sql`${t.savedPrompts.revision} + 1`,
        updatedBy: P('actor'),
        updatedAt: P('now'),
      })
      .where(inWorkspace(t.savedPrompts, asSeen(t))),
  ).prepare(),
)

const deletePrompt = prepared((db, t) =>
  captureWrite(db.delete(t.savedPrompts).where(inWorkspace(t.savedPrompts, asSeen(t)))).prepare(),
)

const toPrompt = (row: typeof savedPrompts.$inferSelect): SavedPromptWire => ({
  id: row.id,
  repoId: row.repoId,
  name: row.name,
  text: row.text,
  revision: row.revision,
  createdBy: row.createdBy,
  updatedBy: row.updatedBy,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
})

/** Where a prompt belongs: one person's, or one project's. */
export type SavedPromptPlace =
  | { readonly owner: UserId; readonly repoId: null }
  | { readonly owner: null; readonly repoId: RepoId }

interface SavedPromptWrite {
  readonly id: string
  readonly name: string
  readonly text: string
  readonly actor: UserId
  readonly now: string
}

export class SavedPromptsRepository {
  private readonly db: WorkspaceDb

  constructor(queries: WorkspaceQueries) {
    this.db = queries.db
  }

  /** The prompts among `ids`, for the record builder. */
  async byIds(ids: readonly string[]): Promise<SavedPromptWire[]> {
    const unique = [...new Set(ids)]
    const out: SavedPromptWire[] = []
    for (let at = 0; at < unique.length; at += 500) {
      const chunk = unique.slice(at, at + 500)
      const size = inListSize(chunk.length)
      const rows = await promptsOfIds(this.db, size).all(inListValues(chunk, size, 'ids'))
      out.push(...rows.map(toPrompt))
    }
    return out
  }

  async get(id: string): Promise<SavedPromptWire | undefined> {
    return (await this.byIds([id]))[0]
  }

  /** Every prompt, a page at a time in id order. */
  async *pages(pageSize = 500): AsyncGenerator<SavedPromptWire[]> {
    let after = ''
    for (;;) {
      const rows = await promptsAfter(this.db).all({ after, limit: pageSize })
      if (rows.length > 0) yield rows.map(toPrompt)
      if (rows.length < pageSize) return
      after = rows[rows.length - 1]!.id
    }
  }

  /** How many prompts the person, or the project, has. */
  async countIn(place: SavedPromptPlace): Promise<number> {
    const row =
      place.owner === null
        ? await countOfRepo(this.db).get({ repoId: place.repoId })
        : await countOfOwner(this.db).get({ owner: place.owner })
    return row?.n ?? 0
  }

  async insert(input: SavedPromptWrite & SavedPromptPlace): Promise<void> {
    await insertPrompt(this.db).run({ ...input })
  }

  /** False, and nothing written, when the prompt is no longer at `seen`. */
  async update(input: SavedPromptWrite & { readonly seen: number }): Promise<boolean> {
    return (await updatePrompt(this.db).run({ ...input })).changes > 0
  }

  async delete(id: string, seen: number): Promise<boolean> {
    return (await deletePrompt(this.db).run({ id, seen })).changes > 0
  }
}
