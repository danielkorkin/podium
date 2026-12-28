/**
 * CHECKPOINTS OF A CHECKOUT'S FILES (POD-17). The daemon saves the files of a checkout at the
 * start and the end of every agent turn, in git's own object store, and answers two machine
 * queries about them (`checkpoint.list`, `checkpoint.diff`). The machine command
 * `checkpoint.restore` puts files back: to a checkpoint, or to the last commit ("discard").
 * A restore changes files only, never a conversation.
 */
import { boundedArray } from '@podium/model'
import { z } from 'zod'

/** The most checkpoints a daemon keeps per checkout; the oldest leaves first. */
export const CHECKPOINTS_KEPT = 50
/** The most a list answer names: those kept, and the one just taken while the oldest goes. */
export const CHECKPOINTS_LISTED_MAX = CHECKPOINTS_KEPT + 1
/** The most changed files an answer or a result names; `total` has the whole count. */
export const CHECKPOINT_FILES_MAX = 500
/** The most paths one restore names. */
export const CHECKPOINT_PATHS_MAX = 100

/** `<time in ms, 13 digits>-<8 hex>`: sorts by time, and is a safe last part of a ref name. */
export const CheckpointId = z
  .string()
  .max(22)
  .regex(/^\d{13}-[0-9a-f]{8}$/)

/** Why a checkpoint was taken. A value a newer daemon adds reads as `turn-end`. */
export const CheckpointReason = z
  .enum(['turn-start', 'turn-end', 'before-restore', 'before-discard'])
  .catch('turn-end')
export type CheckpointReason = z.infer<typeof CheckpointReason>

export const CheckpointWire = z.object({
  id: CheckpointId,
  /** When it was taken, by the machine's clock (ISO). */
  at: z.string().max(64),
  reason: CheckpointReason,
  /** The session whose turn it was; absent for one taken before a restore. */
  sessionId: z.string().max(512).optional(),
  /** How many files differ from the checkpoint before it; absent for the first. */
  changed: z.number().int().nonnegative().optional(),
  /** Taken at a turn's start when the agent had already changed files: not exactly the start. */
  approximate: z.literal(true).optional(),
})
export type CheckpointWire = z.infer<typeof CheckpointWire>

/** What the daemon keeps with a checkpoint in the repository: the message of its commit. */
export const CheckpointRecord = z.object({
  v: z.literal(1),
  at: z.string(),
  reason: CheckpointReason,
  sessionId: z.string().optional(),
  changed: z.number().optional(),
  approximate: z.literal(true).optional(),
  /** The checkout's folder: the clean-up after a removed worktree names it. */
  root: z.string(),
  /** Untracked files left out: too large, or a repository of their own. */
  skipped: z.array(z.string()).default([]),
  /** More were left out than `skipped` names. */
  skippedMore: z.literal(true).optional(),
})
export type CheckpointRecord = z.infer<typeof CheckpointRecord>

/**
 * Why all files cannot be restored at once: other sessions' edits are in the folder too.
 * `main-checkout`: the repository's main checkout; `other-sessions`: more than one agent runs here.
 */
export const CheckpointShared = z.enum(['main-checkout', 'other-sessions'])
export type CheckpointShared = z.infer<typeof CheckpointShared>

const Path = z.string().min(1).max(4096)

export const CheckpointListAnswer = z.object({
  /** Newest first. */
  checkpoints: boundedArray(CheckpointWire, CHECKPOINTS_LISTED_MAX),
  /** Older ones are still in the repository and are not listed. */
  truncated: z.literal(true).optional(),
  shared: CheckpointShared.optional(),
  /** An agent is in the middle of a turn in this folder. */
  working: z.boolean(),
  /** A merge, rebase, cherry-pick or revert is unfinished here: only single files go back. */
  merging: z.boolean(),
})
export type CheckpointListAnswer = z.infer<typeof CheckpointListAnswer>

/** One file a restore would change: `A` comes back, `D` goes away, `M` changes. */
export const CheckpointFile = z.object({ path: Path, status: z.enum(['A', 'M', 'D']) })
export type CheckpointFile = z.infer<typeof CheckpointFile>

/** `gone`: the checkpoint is no longer kept. `patch` only when the request named a path. */
export const CheckpointDiffAnswer = z.object({
  gone: z.boolean().optional(),
  files: boundedArray(CheckpointFile, CHECKPOINT_FILES_MAX),
  total: z.number().int().nonnegative(),
  patch: z.string().optional(),
})
export type CheckpointDiffAnswer = z.infer<typeof CheckpointDiffAnswer>

/**
 * THE BODY OF `checkpoint.restore`. `cwd` is the checkout; the server fills the sandbox
 * (`repoRoot`, `worktreeRoot`) from its own rows. Without `checkpoint`, the paths go back to the
 * last commit, staged changes included. Without `paths`, every file is restored, which a shared
 * checkout refuses, as does one with an unfinished merge or rebase. `whileWorking`: the person was
 * told that an agent is mid-turn and said go on; it never applies to a restore of every file.
 */
export const CheckpointRestoreCommandBody = z
  .object({
    cwd: Path,
    repoRoot: Path,
    worktreeRoot: Path.optional(),
    checkpoint: CheckpointId.optional(),
    paths: z.array(Path).min(1).max(CHECKPOINT_PATHS_MAX).optional(),
    whileWorking: z.literal(true).optional(),
  })
  .refine((body) => body.checkpoint !== undefined || body.paths !== undefined, {
    message: 'a restore names a checkpoint, or the files to discard',
  })
export type CheckpointRestoreCommandBody = z.infer<typeof CheckpointRestoreCommandBody>

/**
 * Why a file was left as it is: `not-saved`, Podium keeps no copy of what is there now (ignored by
 * git, or too large), so it could not be undone; `submodule`, a repository inside the repository.
 */
export const CheckpointKeptReason = z.enum(['not-saved', 'submodule'])
export type CheckpointKeptReason = z.infer<typeof CheckpointKeptReason>

export const CheckpointRestoreCommandResult = z.object({
  /** The folder's root on the machine. */
  root: Path.optional(),
  /** The files changed, relative to the root: the first {@link CHECKPOINT_RESULT_FILES_MAX}. */
  files: z.array(Path).optional(),
  total: z.number().int().nonnegative().optional(),
  kept: z.array(z.object({ path: Path, reason: CheckpointKeptReason })).optional(),
  keptTotal: z.number().int().nonnegative().optional(),
  /** When the checkpoint that was restored was taken; absent for a discard. */
  at: z.string().max(64).optional(),
  /** The checkpoint that holds the files as they were before: restoring it undoes this. */
  undo: CheckpointId.optional(),
  error: z.string().max(2000).optional(),
})
export type CheckpointRestoreCommandResult = z.infer<typeof CheckpointRestoreCommandResult>

/** The most files, and the most kept files, a result names (a result is at most 64 KB). */
export const CHECKPOINT_RESULT_FILES_MAX = 100
