/**
 * THE GIT STATE OF ONE CHECKOUT, IN ONE ANSWER (POD-7677; ADR 15 D5).
 *
 * The server sends the probe's whole input in one machine query (`git.state`); the
 * daemon runs the shared probe (`probeGitState` of `@podium/model`, the function the server ran
 * before) over its local git and answers with the whole `IssueGitState`. The server used to send
 * one request per git step, about six per probe.
 */
import {
  type GitProbeIo,
  type GitProbeTarget,
  type GitWorktreeChanges,
  type IssueGitState,
  probeGitState,
} from '@podium/model'
import type { MACHINE_QUERY_KINDS, QueryAnswer, QueryRequest, RepoOp } from '@podium/protocol'
import { gitProbeTargetFromWire } from '@podium/protocol/daemon'
import { checkoutOf, filesNow } from '../checkpoints/store'
import { conflictEnding } from '../git/conflict-facts'
import { runGit } from '../git/run-git'
import { declaresTests } from '../project-commands/definition'
import { localRepoOp } from '../repo-op-exec'

/** This machine's git, as the probe's port. The machine id is ignored: this is the machine. */
export const localGitProbeIo: GitProbeIo = {
  repoOp: async (op, cwd, args) => await localRepoOp(op as RepoOp, cwd, args),
}

/** The files a worktree changes, or `undefined` when git cannot say. */
export type ReadChanges = (
  target: GitProbeTarget,
  state: IssueGitState,
) => Promise<GitWorktreeChanges | undefined>

/** What the project says of tests, and whether the last run's code is still there (POD-13). */
export type ReadTests = (
  target: GitProbeTarget,
  last: QueryRequest<typeof MACHINE_QUERY_KINDS.gitState>['tests'],
) => Promise<QueryAnswer<typeof MACHINE_QUERY_KINDS.gitState>['tests']>

export const readTests =
  (signal?: AbortSignal): ReadTests =>
  async ({ cwd }, last) => {
    const declared = await declaresTests(cwd)
    if (!last) return { declared }
    const stale = await (async () => {
      const checkout = await checkoutOf(cwd)
      if (!checkout) return undefined
      const files = await filesNow(checkout, {
        without: last.without,
        ...(signal ? { signal } : {}),
      })
      return files !== last.tree
    })().catch(() => undefined)
    return { declared, ...(stale === undefined ? {} : { stale }) }
  }

/** How the issue's stopped rebase is now, by git's own notes and history. */
export type ReadConflict = (
  target: GitProbeTarget,
  asked: NonNullable<QueryRequest<typeof MACHINE_QUERY_KINDS.gitState>['conflict']>,
) => Promise<QueryAnswer<typeof MACHINE_QUERY_KINDS.gitState>['conflict']>

export const readConflict: ReadConflict = async ({ cwd, branch, parentBranch }, { onto }) =>
  branch === null
    ? undefined
    : await conflictEnding(runGit, cwd, { branch, parent: parentBranch, onto })

/**
 * Answer one probe query. Never throws: a failed probe answers `ok: false` and its reason. An
 * issue's own worktree also says which files it changes (POD-22), so whatever refreshes the git
 * state refreshes them too; failing to read them leaves the state standing alone.
 */
export async function answerGitState(
  msg: QueryRequest<typeof MACHINE_QUERY_KINDS.gitState>,
  io: GitProbeIo = localGitProbeIo,
  readChanges?: ReadChanges,
  tests?: ReadTests,
  conflict?: ReadConflict,
): Promise<QueryAnswer<typeof MACHINE_QUERY_KINDS.gitState>> {
  try {
    const target = gitProbeTargetFromWire(msg.target)
    const state = await probeGitState(io, target, msg.now)
    const changes = target.shared
      ? undefined
      : await readChanges?.(target, state).catch(() => undefined)
    const tested = target.shared
      ? undefined
      : await tests?.(target, msg.tests).catch(() => undefined)
    const ending =
      target.shared || !msg.conflict
        ? undefined
        : await conflict?.(target, msg.conflict).catch(() => undefined)
    return {
      ok: true,
      state,
      ...(changes ? { changes } : {}),
      ...(tested ? { tests: tested } : {}),
      ...(ending ? { conflict: ending } : {}),
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}
