/**
 * A STOPPED REBASE ON THE WIRE (POD-14): what the `git.conflict` query answers and what an issue
 * git command reports with its `conflict`. In its own file because the queries are in the browser
 * barrel and the commands (`machine-commands.ts`) are daemon-only; that file exports it again.
 */
import { boundedArray } from '@podium/model'
import { z } from 'zod'

/** The most conflicted files, and commits of one side, an {@link IssueConflictFacts} names. */
export const CONFLICT_FILES_MAX = 50
export const CONFLICT_COMMITS_MAX = 20
/** The most issues, and the most branch tips, one {@link ConflictCommit} names. */
export const CONFLICT_REFS_MAX = 5
export const CONFLICT_TIPS_MAX = 5
/** The longest issue reference a {@link ConflictCommit} carries; no real one is longer. */
export const CONFLICT_REF_MAX_LENGTH = 64

/** One commit that touched a conflicted file. */
const ConflictCommit = z.object({
  sha: z.string().max(128),
  subject: z.string().max(300),
  /** Issue references the commit names itself (`Podium-Issue: POD-9`, `[POD-9]`, `… (POD-9)`). */
  refs: boundedArray(z.string().max(CONFLICT_REF_MAX_LENGTH), CONFLICT_REFS_MAX).optional(),
  /** The commit names more issues than `refs` holds. */
  moreRefs: z.literal(true).optional(),
  /**
   * Local issue branches whose tip is this commit or a later one of the same side, the nearest
   * first. One of them that landed at that tip brought the commit in, or landed after it.
   */
  tips: boundedArray(
    z.object({ branch: z.string().max(1024), sha: z.string().max(128) }),
    CONFLICT_TIPS_MAX,
  ).optional(),
  /** More branches end there than `tips` holds. */
  moreTips: z.literal(true).optional(),
})
export type ConflictCommit = z.infer<typeof ConflictCommit>

/**
 * WHAT A STOPPED REBASE STOPPED ON (POD-14), read while it is still in progress: the files with
 * conflicts, and the commits of each side, since the two parted, that touched those files (newest
 * first). `ours` is the task's branch, `theirs` the branch it is rebased onto. The counts are of
 * all; the lists are cut.
 */
export const IssueConflictFacts = z.object({
  files: boundedArray(z.string().max(4096), CONFLICT_FILES_MAX),
  fileCount: z.number().int().nonnegative(),
  ours: boundedArray(ConflictCommit, CONFLICT_COMMITS_MAX),
  oursCount: z.number().int().nonnegative(),
  theirs: boundedArray(ConflictCommit, CONFLICT_COMMITS_MAX),
  theirsCount: z.number().int().nonnegative(),
  /** The commit of the task that could not be applied. */
  stoppedAt: z.string().max(128).optional(),
  /** The commit the branch was being put onto. Absent from an older machine. */
  onto: z.string().max(128).optional(),
})
export type IssueConflictFacts = z.infer<typeof IssueConflictFacts>

/** A rebase in progress in a worktree, by git's own notes. */
export const RebaseInProgress = z.object({
  /** The branch being rebased (`issue/12-search`); absent when HEAD was detached before it. */
  branch: z.string().max(1024).optional(),
  /** Where that branch was, and the commit it is put onto. */
  from: z.string().max(128),
  onto: z.string().max(128),
  /** When it began (milliseconds): a later rebase of the same commits is another one. */
  startedAt: z.number().int().nonnegative(),
})
export type RebaseInProgress = z.infer<typeof RebaseInProgress>

/** `rebase: null`: none is in progress there. `facts` is what it stands at now. */
export const GitConflictAnswer = z.object({
  rebase: RebaseInProgress.nullable(),
  facts: IssueConflictFacts.optional(),
})
export type GitConflictAnswer = z.infer<typeof GitConflictAnswer>
