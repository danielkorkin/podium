/**
 * TWO ACTIVE ISSUES THAT CHANGE THE SAME FILES (POD-22).
 *
 * An issue's machine reports which files its worktree changes with every git state probe, so an
 * overlap is looked for when a turn ends, a commit is made or a parent branch moves, and never on
 * a timer. A report equal to the last one stops here.
 *
 * PATHS ARE COMPARED ON THE SERVER, so worktrees on different machines meet. Only pairs that share
 * a file are put to git, in one query to the reporting issue's machine; a pair with a commit that
 * machine does not have stays "same files", and nothing is said about a conflict.
 *
 * A WORKTREE THAT CHANGES TOO MANY FILES TO REPORT meets every other active issue of its repository
 * as a `cut` pair, with or without a shared file seen: silence would read as "no overlap".
 *
 * TWO REPORTS AT ONCE CONVERGE. Each is saved before the others are read, so the later of the two
 * sees both. A pair is written only while both reports are still the ones compared: when one moved
 * on, its own comparison writes the pair.
 *
 * IT CLEARS when a comparison finds nothing shared, and when either issue stops being active
 * ({@link WorktreeOverlaps.clearEnded}, called on saved issue changes from any process).
 */
import { createLogger } from '@podium/logger'
import {
  type GitWorktreeChanges,
  type IssueGitState,
  type IssueId,
  isFinished,
  isGeneratedPath,
  type MachineId,
  OVERLAP_FILES_MAX,
} from '@podium/model'
import type { ConflictNow } from '@podium/protocol/command-status'
import {
  GIT_OVERLAP_PAIRS_MAX,
  GIT_OVERLAP_PATHS_MAX,
  type GitOverlapAnswer,
  type GitOverlapPairAnswer,
  type GitOverlapRequest,
} from '@podium/protocol/daemon'
import type { IssueRow } from '../../store'
import type { ActiveWorktree, OverlapFacts } from '../../store/issue-overlaps'
import type { IssueStore } from './service/core'
import type { ReportedTests } from './test-state'

const log = createLogger('server:issues')

/** A probe's answer: the state, and the files the worktree changes when the machine could say. */
export interface ProbedGitState {
  state: IssueGitState
  changes?: GitWorktreeChanges
  /** What the project says of tests, and whether the last run's code is there (POD-13). */
  tests?: ReportedTests
  /** How the issue's stopped rebase is now, when that was asked and git could say. */
  conflict?: ConflictNow['state']
}

export type GitOverlapPort = (
  request: GitOverlapRequest,
  machineId: MachineId | undefined,
) => Promise<GitOverlapAnswer>

/** Still being worked on, in a worktree of its own. In review counts: it has not landed. */
export function hasActiveWorktree(row: IssueRow): boolean {
  return (
    row.worktreePath !== null &&
    !row.archived &&
    !row.deletedAt &&
    !row.landedAt &&
    !isFinished(row)
  )
}

interface Shared {
  readonly other: ActiveWorktree
  /** Files both change, generated ones last. */
  readonly paths: readonly string[]
}

/** The files both change, or nothing when they are all lock files and generated ones. */
function sharedPaths(ours: GitWorktreeChanges, theirs: GitWorktreeChanges): string[] {
  const mine = new Set([...ours.committed, ...ours.uncommitted])
  const both = [...new Set([...theirs.committed, ...theirs.uncommitted])]
    .filter((path) => mine.has(path))
    .sort()
  const written = both.filter((path) => !isGeneratedPath(path))
  return written.length === 0 ? [] : [...written, ...both.filter(isGeneratedPath)]
}

/**
 * What a pair shares once git has answered. The reports are measured from each issue's parent
 * branch; git measures from the commit the two have in common, so an issue stacked on the other
 * one does not meet the work it already contains.
 */
export function overlapFacts(
  ours: GitWorktreeChanges,
  shared: { readonly other: Pick<ActiveWorktree, 'changes'>; readonly paths: readonly string[] },
  answer: GitOverlapPairAnswer | null,
  generated: ReadonlySet<string>,
): OverlapFacts | undefined {
  const theirs = shared.other.changes
  const ourCommits = new Set(answer?.ours ?? ours.committed)
  const theirCommits = new Set(answer?.theirs ?? theirs.committed)
  const ourEdits = new Set(ours.uncommitted)
  const theirEdits = new Set(theirs.uncommitted)
  const asked = new Set(shared.paths.slice(0, GIT_OVERLAP_PATHS_MAX))
  const both = shared.paths.filter(
    (path) =>
      !asked.has(path) ||
      ((ourCommits.has(path) || ourEdits.has(path)) &&
        (theirCommits.has(path) || theirEdits.has(path))),
  )
  const written = both.filter((path) => !isGeneratedPath(path) && !generated.has(path))
  const cut = Boolean(ours.cut || theirs.cut)
  if (written.length === 0 && !cut) return undefined

  const conflicts = new Set(answer?.conflicts ?? [])
  // git tried the commits. A file with later edits in either worktree is not settled by that.
  const settled = (path: string): boolean =>
    answer !== null &&
    answer.conflicts !== null &&
    asked.has(path) &&
    !ourEdits.has(path) &&
    !theirEdits.has(path)
  const files = written.map((path) =>
    conflicts.has(path)
      ? { path, conflict: true }
      : settled(path)
        ? { path, conflict: false }
        : { path },
  )
  return {
    files: [
      ...files.filter((file) => file.conflict === true),
      ...files.filter((file) => file.conflict !== true),
    ].slice(0, OVERLAP_FILES_MAX),
    fileCount: written.length,
    generatedCount: both.length - written.length,
    merge: files.some((file) => file.conflict === true)
      ? 'conflict'
      : !cut && files.every((file) => file.conflict === false)
        ? 'clean'
        : 'unknown',
    cut,
  }
}

export class WorktreeOverlaps {
  constructor(private readonly store: IssueStore) {}

  private get saved() {
    return this.store.deps.store.issues.overlaps
  }

  /** An issue's machine said which files its worktree changes. */
  async reported(id: IssueId, changes: GitWorktreeChanges): Promise<void> {
    const pending = await this.store.writeAsServer(async (scope) => {
      const row = await this.store.row(id)
      if (!row?.repoId || !hasActiveWorktree(row)) return undefined
      const fresh = await this.saved.saveChanges(scope, id, changes, this.store.now())
      return fresh ? row.repoId : undefined
    })
    if (pending) await this.compare(id, pending)
  }

  private async compare(id: IssueId, repoId: NonNullable<IssueRow['repoId']>): Promise<void> {
    const before = await this.saved.activeInRepo(repoId)
    const ours = before.find((row) => row.issueId === id)
    if (!ours) return
    const shared = before.flatMap((other): Shared[] => {
      // Two issues in one worktree change the same files by definition.
      const sameFolder =
        other.worktreePath === ours.worktreePath && other.machineId === ours.machineId
      const paths = sameFolder ? [] : sharedPaths(ours.changes, other.changes)
      const cut = !sameFolder && other.issueId !== id && (ours.changes.cut || other.changes.cut)
      return paths.length > 0 || cut ? [{ other, paths }] : []
    })
    const { found, answered } = await this.ask(ours, shared)

    await this.store.writeAsServer(async (scope) => {
      const compared = new Map(before.map((row) => [row.issueId, row.stored]))
      const now = new Map(
        (await this.saved.activeInRepo(repoId)).map((row) => [row.issueId, row.stored]),
      )
      if (now.get(id) !== ours.stored) return
      const unmoved = (other: IssueId) => now.get(other) === compared.get(other)
      const at = this.store.now()
      for (const { otherIssueId } of await this.saved.ofIssues([id]))
        if (!found.has(otherIssueId) && unmoved(otherIssueId))
          await this.saved.removePair(scope, id, otherIssueId)
      for (const [other, facts] of found)
        if (now.has(other) && unmoved(other)) await this.saved.savePair(scope, id, other, facts, at)
      // Unanswered, the pairs stand as "same files" and the next report asks again.
      if (answered) await this.saved.markCompared(scope, id, at)
    })
  }

  private async ask(
    ours: ActiveWorktree,
    shared: readonly Shared[],
  ): Promise<{ found: Map<IssueId, OverlapFacts>; answered: boolean }> {
    const found = new Map<IssueId, OverlapFacts>()
    let answered = true
    for (const pair of shared) {
      const facts = overlapFacts(ours.changes, pair, null, new Set())
      if (facts) found.set(pair.other.issueId, facts)
    }
    const asking = shared.filter((pair) => pair.paths.length > 0)
    for (let at = 0; at < asking.length; at += GIT_OVERLAP_PAIRS_MAX) {
      const part = asking.slice(at, at + GIT_OVERLAP_PAIRS_MAX)
      const answer = await this.store.deps
        .gitOverlap(
          {
            cwd: ours.worktreePath,
            pairs: part.map(({ other, paths }) => ({
              ours: ours.changes.head,
              theirs: other.changes.head,
              paths: paths.slice(0, GIT_OVERLAP_PATHS_MAX),
            })),
          },
          ours.machineId ?? undefined,
        )
        .catch((err: unknown) => {
          log.info('could not compare worktrees with git', { issueId: ours.issueId, err })
          answered = false
          return undefined
        })
      const generated = new Set<string>(answer?.generated)
      for (const [index, pair] of part.entries()) {
        const facts = overlapFacts(ours.changes, pair, answer?.pairs[index] ?? null, generated)
        if (facts) found.set(pair.other.issueId, facts)
        else found.delete(pair.other.issueId)
      }
    }
    return { found, answered }
  }

  /** Forget the issues, of these or of all, that landed, closed or lost their worktree. */
  async clearEnded(ids?: readonly string[]): Promise<void> {
    if ((await this.saved.ended(ids)).length === 0) return
    await this.store.writeAsServer(async (scope) => {
      for (const id of await this.saved.ended(ids)) await this.saved.forget(scope, id)
    })
  }
}
