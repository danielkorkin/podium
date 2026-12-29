/**
 * PUTTING FILES BACK, ON THE MACHINE (POD-17): the machine command `checkpoint.restore`, and the
 * reads beside it (`checkpoint.list`, `checkpoint.diff`).
 *
 * The body names a checkpoint, or none for the last commit ("discard", which also drops what is
 * staged for those files); and the files, or none for all of them. The machine decides, just
 * before it changes anything, from the sessions it holds:
 * - an agent is mid-turn in the folder: refused `working`, unless the person was told and named
 *   single files (`whileWorking`);
 * - all files in a shared checkout (the main one, or one where another agent runs): `shared`;
 * - a merge or rebase is unfinished: `merging`, for all files and for a discard, which would drop
 *   the conflict git recorded in the index. A single file from a checkpoint leaves the index alone.
 * It looks again once the files are saved, which can take a while.
 *
 * THE FILES ARE SAVED FIRST. Without that checkpoint nothing changes (`not-saved`), so every
 * restore can be undone by restoring it.
 *
 * LOCKS: the repository's, then the checkout's, as `../git/repo-lock.ts` orders them. A restart
 * while it ran ends `unknown` `check-files`: running it again would save half-restored files as
 * the newest checkpoint and could undo what the person did since.
 */

import { createLogger } from '@podium/logger'
import {
  CHECKPOINT_FILES_MAX,
  CHECKPOINT_RESULT_FILES_MAX,
  CHECKPOINTS_LISTED_MAX,
  type CheckpointDiffAnswer,
  type CheckpointListAnswer,
  CheckpointRestoreCommandBody,
  type CheckpointRestoreCommandResult,
  type CheckpointShared,
} from '@podium/protocol'
import { isGitLockFailure } from '../git/git-lock-retry'
import {
  RepoBusyError,
  type RepoLockOptions,
  withRepoLock,
  withWorktreePathLock,
} from '../git/repo-lock'
import type {
  CommandKindDefinition,
  CommandRunContext,
  CommandRunOutcome,
} from '../machine-commands/kinds'
import { QueryFailure } from '../machine-queries/kinds'
import { checkRepoOpRoot } from '../repo-root-check'
import { CheckpointGitError } from './git'
import {
  applyFiles,
  type Checkout,
  type CheckpointLimits,
  checkoutOf,
  checkpointToWire,
  diffToCheckpoint,
  dropCheckpointsOf,
  gitOperationOpen,
  lastCommitTree,
  listCheckpoints,
  takeCheckpoint,
  unstage,
} from './store'

/** An agent session this daemon runs, and whether it is mid-turn. */
export interface FolderAgent {
  readonly sessionId: string
  readonly cwd: string
  readonly working: boolean
}

export interface CheckpointDeps {
  /** The agents running on this machine; shells are not agents. */
  agents(): readonly FolderAgent[]
  readonly lock?: RepoLockOptions
  readonly limits?: CheckpointLimits
}

const log = createLogger('daemon:checkpoints')

const ERROR_MAX = 2000
/** The bytes of file names a result carries, well inside its 64 KB. */
const NAMES_MAX_BYTES = 24 * 1024

/** Who else is in this checkout. A worktree inside the main checkout's folder is not in it. */
async function useOf(
  checkout: Checkout,
  deps: CheckpointDeps,
): Promise<{ shared?: CheckpointShared; working: boolean; merging: boolean }> {
  const near = deps.agents().filter((agent) => agent.cwd !== '')
  const roots = await Promise.all(near.map(async (agent) => (await checkoutOf(agent.cwd))?.root))
  const here = near.filter((_, at) => roots[at] === checkout.root)
  const shared: CheckpointShared | undefined = checkout.main
    ? 'main-checkout'
    : here.length > 1
      ? 'other-sessions'
      : undefined
  return {
    ...(shared ? { shared } : {}),
    working: here.some((agent) => agent.working),
    merging: await gitOperationOpen(checkout),
  }
}

/** As many of `items` as a result may name. */
function named<T>(items: readonly T[], pathOf: (item: T) => string): T[] {
  const out: T[] = []
  let bytes = 0
  for (const item of items) {
    bytes += Buffer.byteLength(pathOf(item)) + 32
    if (out.length >= CHECKPOINT_RESULT_FILES_MAX || bytes > NAMES_MAX_BYTES) break
    out.push(item)
  }
  return out
}

const failed = (
  reason: string,
  result?: Partial<CheckpointRestoreCommandResult>,
): CommandRunOutcome => ({
  state: 'failed',
  reason,
  ...(result ? { result } : {}),
})
const words = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, ERROR_MAX)
const locked = (error: unknown): boolean =>
  error instanceof CheckpointGitError && isGitLockFailure(error.output)

export function checkpointRestoreCommand(
  deps: CheckpointDeps,
): CommandKindDefinition<CheckpointRestoreCommandBody> {
  const restore = async (
    body: CheckpointRestoreCommandBody,
    checkout: Checkout,
    context: CommandRunContext,
  ): Promise<CommandRunOutcome> => {
    if (context.signal.aborted) return { state: 'cancelled' }
    const { root } = checkout
    const refusal = async (): Promise<CommandRunOutcome | undefined> => {
      const use = await useOf(checkout, deps)
      if (use.merging && !(body.checkpoint && body.paths)) return failed('merging', { root })
      if (body.paths === undefined && use.shared) return failed('shared', { root })
      if (use.working && !(body.whileWorking && body.paths)) return failed('working', { root })
      return undefined
    }
    const refused = await refusal()
    if (refused) return refused

    const checkpoint = body.checkpoint
      ? (await listCheckpoints(checkout)).find((held) => held.id === body.checkpoint)
      : undefined
    if (body.checkpoint && !checkpoint) return failed('gone', { root })

    let saved: Awaited<ReturnType<typeof takeCheckpoint>>
    try {
      saved = await takeCheckpoint(checkout, {
        reason: checkpoint ? 'before-restore' : 'before-discard',
        ...(deps.limits ? { limits: deps.limits } : {}),
      })
    } catch (error) {
      return failed('not-saved', { root, error: words(error) })
    }
    const late = context.signal.aborted ? { state: 'cancelled' as const } : await refusal()
    if (late) return late
    const undo = saved.checkpoint.id
    try {
      const target = checkpoint ?? {
        tree: await lastCommitTree(checkout),
        skipped: [],
        skippedMore: false,
      }
      // The index first: on a lock file nothing has changed yet.
      if (!checkpoint && body.paths) {
        try {
          await unstage(checkout, body.paths)
        } catch (error) {
          if (locked(error)) return failed('git-locked', { root, error: words(error) })
          throw error
        }
      }
      const done = await applyFiles(checkout, saved.captured, target, body.paths)
      return {
        state: 'succeeded',
        result: {
          root,
          files: named(done.changed, (path) => path),
          total: done.changed.length,
          kept: named(done.kept, (file) => file.path),
          keptTotal: done.kept.length,
          undo,
          ...(checkpoint ? { at: checkpoint.at } : {}),
        } satisfies CheckpointRestoreCommandResult,
      }
    } catch (error) {
      return failed('git-failed', { root, undo, error: words(error) })
    }
  }

  return {
    schema: CheckpointRestoreCommandBody,
    onRestart: { check: async () => ({ state: 'unknown', reason: 'check-files' }) },
    run: async (body, context) => {
      const checked = await checkRepoOpRoot(body)
      if (!checked.ok) return failed('refused', { error: checked.error })
      const checkout = await checkoutOf(checked.cwd)
      if (!checkout) return failed('refused')
      try {
        return await withRepoLock(
          checkout.root,
          () =>
            withWorktreePathLock(checkout.root, () => restore(body, checkout, context), deps.lock),
          deps.lock,
        )
      } catch (error) {
        if (error instanceof RepoBusyError) return failed('repo-busy')
        throw error
      }
    },
  }
}

/**
 * A worktree removal the server ordered (`worktree.free`, `issue.cleanup`), with the checkpoints of
 * the worktree dropped after it. The removal's own outcome never changes.
 */
export function withCheckpointCleanup<
  Body extends { repoPath: string; worktreePath?: string | undefined },
>(definition: CommandKindDefinition<Body>): CommandKindDefinition<Body> {
  return {
    ...definition,
    run: async (body, context) => {
      const outcome = await definition.run(body, context)
      if (outcome.state === 'succeeded' && body.worktreePath) {
        try {
          await dropCheckpointsOf(body.repoPath, body.worktreePath)
        } catch (err) {
          log.warn('could not drop the checkpoints of a removed worktree', { err })
        }
      }
      return outcome
    },
  }
}

// ── The reads ────────────────────────────────────────────────────────────────

async function checkoutAt(cwd: string): Promise<Checkout> {
  const checkout = await checkoutOf(cwd)
  if (!checkout) throw new QueryFailure('This folder is not in a git repository.')
  return checkout
}

export async function answerCheckpointList(
  cwd: string,
  deps: CheckpointDeps,
): Promise<CheckpointListAnswer> {
  const checkout = await checkoutAt(cwd)
  const [checkpoints, use] = await Promise.all([listCheckpoints(checkout), useOf(checkout, deps)])
  return {
    // More are there when the oldest could not be dropped.
    checkpoints: checkpoints.slice(0, CHECKPOINTS_LISTED_MAX).map(checkpointToWire),
    ...(checkpoints.length > CHECKPOINTS_LISTED_MAX ? { truncated: true as const } : {}),
    ...use,
  }
}

/** The bytes the answer needs beside the patch. */
const PATCH_ROOM_BYTES = 1024 * 1024

export async function answerCheckpointDiff(
  cwd: string,
  request: { checkpoint: string; path?: string | undefined },
  maxAnswerBytes: number,
  signal: AbortSignal,
): Promise<CheckpointDiffAnswer> {
  const checkout = await checkoutAt(cwd)
  const target = (await listCheckpoints(checkout)).find((held) => held.id === request.checkpoint)
  if (!target) return { gone: true, files: [], total: 0 }
  const found = await diffToCheckpoint(checkout, target, {
    ...(request.path === undefined ? {} : { path: request.path }),
    signal,
    maxPatchBytes: Math.max(1, maxAnswerBytes - PATCH_ROOM_BYTES),
  })
  return {
    // Those it would delete first: a person is shown them, however long the list is.
    files: [...found.files]
      .sort((a, b) => Number(b.status === 'D') - Number(a.status === 'D'))
      .slice(0, CHECKPOINT_FILES_MAX),
    total: found.files.length,
    ...(found.patch === undefined ? {} : { patch: found.patch }),
  }
}
