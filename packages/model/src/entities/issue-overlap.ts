/**
 * TWO ACTIVE TASKS THAT CHANGE THE SAME FILES (POD-22).
 *
 * Each task's machine reports which files its worktree changes ({@link GitWorktreeChanges}, with
 * the git state it reports anyway). The server compares the tasks of one repository and keeps one
 * `issueOverlap` record for each direction of a pair: "this task, and the other one it meets".
 *
 * The feed id names BOTH tasks ({@link issueOverlapRowId}), and a person receives the record only
 * when they may read both, so a task is never named to someone who cannot see it.
 */
import { z } from 'zod'
import { IssueIdField } from '../ids'
import { joinKeyParts, splitKeyParts } from '../ids/keys'
import { boundedArray } from '../wire-bounds'

/** The most changed files one worktree reports. */
export const WORKTREE_CHANGES_MAX = 2_000
/** The most files an overlap names; `fileCount` counts them all. */
export const OVERLAP_FILES_MAX = 50

const RepoFile = z.string().min(1).max(4096)

/** What one worktree changes: since it left its parent branch, and not yet committed. */
export const GitWorktreeChanges = z.object({
  /** The commit the worktree is on. */
  head: z.string().min(1).max(128),
  /** Paths relative to the repository. A moved file is both its names. */
  committed: boundedArray(RepoFile, WORKTREE_CHANGES_MAX),
  uncommitted: boundedArray(RepoFile, WORKTREE_CHANGES_MAX),
  /** It changes more files than a report holds, so a file missing here may still be changed. */
  cut: z.boolean().optional(),
})
export type GitWorktreeChanges = z.infer<typeof GitWorktreeChanges>

/** One task's view of one other task it shares changed files with (synced record `issueOverlap`). */
export const IssueOverlapWire = z.object({
  issueId: IssueIdField,
  otherIssueId: IssueIdField,
  /** Files both change, the conflicting ones first. Never a lock file or a generated one. */
  files: boundedArray(
    z.object({ path: RepoFile, conflict: z.boolean().optional() }),
    OVERLAP_FILES_MAX,
  ),
  /** 0 only on a `cut` pair: no shared file was seen among those reported. */
  fileCount: z.number().int().nonnegative(),
  /** Lock files and generated files both change, beside `files`. */
  generatedCount: z.number().int().nonnegative(),
  /**
   * What git says about merging the two branches as committed: `conflict`, `clean`, or `unknown`
   * when it was not checked: the machine was away or lacks a commit, a shared file has uncommitted
   * edits, or the pair is `cut`. Open, so an older client still lists a later answer.
   */
  merge: z.string(),
  /** One of the two changes too many files to compare them all ({@link WORKTREE_CHANGES_MAX}). */
  cut: z.boolean(),
  updatedAt: z.string(),
})
export type IssueOverlapWire = z.infer<typeof IssueOverlapWire>

/** An overlap as `podium issue show` prints it: the other task named, for a reader who may see it. */
export interface IssueShowOverlap extends Omit<IssueOverlapWire, 'issueId' | 'otherIssueId'> {
  readonly issue: { readonly id: string; readonly displayRef: string; readonly title: string }
}

const ROW_SEP = '\n'

export function issueOverlapRowId(issueId: string, otherIssueId: string): string {
  return joinKeyParts(ROW_SEP, [issueId, otherIssueId])
}

/** Inverse of {@link issueOverlapRowId}; `null` for an id it never made. */
export function parseIssueOverlapRowId(
  id: string,
): { issueId: string; otherIssueId: string } | null {
  try {
    const [issueId, otherIssueId] = splitKeyParts(ROW_SEP, id, 2) as [string, string]
    return issueId && otherIssueId ? { issueId, otherIssueId } : null
  } catch {
    return null
  }
}
