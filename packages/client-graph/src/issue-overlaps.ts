/**
 * THE OTHER ACTIVE TASKS THAT CHANGE A TASK'S FILES (POD-22), for its page.
 *
 * Reading them holds the task's `issueOverlap.ofIssue` collection, so a device keeps them only
 * while the page is open. The server sends an overlap only to a person who may read both tasks.
 */
import { compareShallow, computed } from 'mobx'
import type { MobxPool, PoolRows } from './pool'

const NONE: readonly string[] = Object.freeze([])

type OverlapRow = PoolRows['issueOverlap']

const conflictsFirst = (a: OverlapRow, b: OverlapRow): number =>
  Number(b.merge === 'conflict') - Number(a.merge === 'conflict') ||
  (a.otherIssueId < b.otherIssueId ? -1 : 1)

/** TRACKED: the task's overlaps as pool ids (`pool.model('issueOverlap', id)`), the ones that
 *  would conflict first. */
export function issueOverlapIds(
  pool: Pick<MobxPool, 'tables' | 'sources' | 'collections'>,
  issueId: string,
): readonly string[] {
  // The read is the hold. What is already here shows while the rest is on its way.
  pool.collections.held({ collection: 'issueOverlap.ofIssue', args: { issueId }, part: 'main' })
  return pool.sources
    .view(`issue-overlaps:${issueId}`, () =>
      computed(
        () => {
          const rows: OverlapRow[] = []
          for (const row of pool.tables.issueOverlap?.values() ?? [])
            if ((row as OverlapRow).issueId === issueId) rows.push(row as OverlapRow)
          return rows.length === 0 ? NONE : rows.sort(conflictsFirst).map((row) => row.id)
        },
        { equals: compareShallow },
      ),
    )
    .get()
}

/** What git could tell of one overlap, in the words of every app. */
export function overlapVerdict(overlap: Pick<OverlapRow, 'merge' | 'fileCount'>): string {
  if (overlap.merge === 'conflict') return 'Would conflict'
  if (overlap.fileCount === 0) return 'Not compared'
  return overlap.merge === 'clean' ? 'No conflict so far' : 'Conflicts not checked'
}

/** Why the files of an overlap are not all there, when they were not all compared. */
export function overlapCutNote(overlap: Pick<OverlapRow, 'cut' | 'fileCount'>): string | null {
  if (!overlap.cut) return null
  return overlap.fileCount === 0
    ? 'One of the two tasks changes too many files to compare them all.'
    : 'Only part of the files were compared: one of the two tasks changes too many.'
}
