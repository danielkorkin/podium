import { isMachineQueryError } from '@podium/client-core/machine-queries'
import { lazy } from '@podium/mobx-helpers'
import type { MachineId } from '@podium/model'
import { AnswerRefresh, type AnswerSignal } from './answer-refresh'
import { type LogEntry, parseLog, type StatusEntry } from './git-panel'
import { unquotePath } from './git-quote'
import { RequestAnswer } from './request-answer'

/**
 * EVERYTHING A TASK CHANGED (POD-223): the working tree against the commit the
 * task's checkout shares with its parent branch, so committed and uncommitted
 * work read as one set. Work the parent gained since is not in it.
 */

interface GitResult {
  ok: boolean
  output: string
}
interface GitArgs {
  root: string
  machineId?: MachineId
}
export interface TaskChangesPorts {
  refreshSignal?: AnswerSignal
  commitOf(input: GitArgs & { ref: string }): Promise<GitResult>
  countCommits(input: GitArgs & { from: string; to: string }): Promise<GitResult>
  mergeBase(input: GitArgs & { sha: string }): Promise<GitResult>
  sinceFiles(input: GitArgs & { sha: string }): Promise<GitResult>
  sinceLog(input: GitArgs & { sha: string }): Promise<GitResult>
}

/** One file of the task: a status entry with its line counts. */
export type TaskFile = StatusEntry & {
  /** Absent for a binary file and for a new file git does not track yet. */
  added?: number
  removed?: number
  binary?: boolean
  /** Both contents by git's ids. Absent while the file on disk has no id yet. */
  contents?: string
}

export interface TaskComparison {
  kind: 'compared'
  parent: string
  /** The commit both sides share; every diff of this comparison is against it. */
  base: string
  /** Tracked files only: `mergeUntracked` adds the new ones. */
  files: TaskFile[]
  commits: LogEntry[]
  /** The task has more commits than were read. */
  moreCommits: boolean
  /** Commits the parent gained since the task started from it. */
  behind: number
}
export type TaskChangesAnswer =
  | TaskComparison
  | { kind: 'no-parent' }
  /** This machine's repository has no branch of that name. */
  | { kind: 'parent-missing'; parent: string }
  | { kind: 'no-common-commit'; parent: string }
  /** The machine's Podium does not know these reads yet. */
  | { kind: 'old-machine' }

export const TASK_COMMIT_LIMIT = 200

/**
 * `git diff --raw --numstat`: first every file with what happened to it, then every
 * file with its counts, in the same order. A rename's counts line writes both names
 * as `src/{a => b}.ts`, so the lists are joined by position; by name only when their
 * lengths differ (a conflicted file has two raw lines).
 */
export function parseSinceFiles(output: string): TaskFile[] {
  const files: TaskFile[] = []
  const counts: { added: string; removed: string; name: string }[] = []
  for (const line of output.split('\n')) {
    const raw = /^:\d+ \d+ (\S+) (\S+) ([A-Z])\d*\t(.+)$/.exec(line)
    if (raw) {
      const [, from, to, letter, names] = raw as unknown as [string, string, string, string, string]
      const [first = '', second] = names.split('\t')
      files.push({
        x: letter,
        y: ' ',
        path: unquotePath(second ?? first),
        untracked: false,
        committed: true,
        ...(second === undefined ? {} : { renamedFrom: unquotePath(first) }),
        // Zeroes: the file on disk differs from what git last stored.
        ...(letter !== 'D' && /^0+$/.test(to) ? {} : { contents: `${from}..${to}` }),
      })
      continue
    }
    const stat = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)
    if (stat) counts.push({ added: stat[1] ?? '', removed: stat[2] ?? '', name: stat[3] ?? '' })
  }
  const byName = new Map(counts.map((count) => [unquotePath(count.name), count]))
  const paired = files.length === counts.length
  const seen = new Map<string, TaskFile>()
  files.forEach((file, index) => {
    const count = paired ? counts[index] : byName.get(file.path)
    const counted: TaskFile =
      count === undefined
        ? file
        : count.added === '-'
          ? { ...file, binary: true }
          : { ...file, added: Number(count.added), removed: Number(count.removed) }
    // A conflicted file is listed twice; "conflicted" is what to say about it.
    const known = seen.get(file.path)
    if (!known || file.x === 'U') seen.set(file.path, { ...known, ...counted })
  })
  return [...seen.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/** The tracked changes, then the new files git does not track yet. */
export function mergeUntracked(files: TaskFile[], status: readonly StatusEntry[]): TaskFile[] {
  const tracked = new Set(files.map((file) => file.path))
  return [...files, ...status.filter((entry) => entry.untracked && !tracked.has(entry.path))]
}

export interface ChangeTotals {
  files: number
  added: number
  removed: number
  /** Files with no line count: new and not tracked yet, or binary. */
  uncounted: number
}
export function changeTotals(files: readonly TaskFile[]): ChangeTotals {
  const totals = { files: files.length, added: 0, removed: 0, uncounted: 0 }
  for (const file of files) {
    if (file.added === undefined) totals.uncounted += 1
    totals.added += file.added ?? 0
    totals.removed += file.removed ?? 0
  }
  return totals
}

/** `git merge-base` ends with status 1 and prints nothing when there is no common commit. */
const saidNothing = (output: string): boolean =>
  output.replace(/^Command failed:.*(?:\n|$)/, '').trim() === ''

const firstLine = (output: string): string => output.split('\n', 1)[0]?.trim() ?? ''

/** The reason a machine that predates these reads gives: the request does not fit. */
const predatesRead = (cause: unknown): boolean =>
  isMachineQueryError(cause) &&
  (cause.reason === 'invalid' ||
    cause.reason === 'unknown-kind' ||
    cause.reason === 'machine-too-old')

export async function readTaskChanges(
  args: GitArgs,
  parent: string | null | undefined,
  ports: TaskChangesPorts,
): Promise<TaskChangesAnswer> {
  if (!parent) return { kind: 'no-parent' }
  // Everything after this line is asked about commit ids, never about a name.
  const tip = await ports.commitOf({ ...args, ref: parent })
  const sha = firstLine(tip.output)
  if (!tip.ok || !/^[0-9a-f]{7,64}$/.test(sha)) return { kind: 'parent-missing', parent }
  let shared: GitResult
  try {
    shared = await ports.mergeBase({ ...args, sha })
  } catch (cause) {
    if (predatesRead(cause)) return { kind: 'old-machine' }
    throw cause
  }
  const base = firstLine(shared.output)
  if (!shared.ok) {
    if (saidNothing(shared.output)) return { kind: 'no-common-commit', parent }
    throw new Error(shared.output)
  }
  const [files, log, behind] = await Promise.all([
    ports.sinceFiles({ ...args, sha: base }),
    ports.sinceLog({ ...args, sha: base }),
    ports.countCommits({ ...args, from: base, to: sha }),
  ])
  if (!files.ok) throw new Error(files.output || 'git could not compare this task.')
  if (!log.ok) throw new Error(log.output || 'git could not list the commits of this task.')
  const commits = parseLog(log.output)
  return {
    kind: 'compared',
    parent,
    base,
    files: parseSinceFiles(files.output),
    commits: commits.slice(0, TASK_COMMIT_LIMIT),
    moreCommits: commits.length > TASK_COMMIT_LIMIT,
    behind: behind.ok ? Number(firstLine(behind.output)) || 0 : 0,
  }
}

/** The open Git panel's comparison. It asks again when the checkout changes. */
export class TaskChanges {
  readonly request = new RequestAnswer<TaskChangesAnswer>()
  private readonly refreshes: AnswerRefresh
  constructor(
    private readonly args: GitArgs,
    private readonly parent: string | null | undefined,
    private readonly ports: TaskChangesPorts,
  ) {
    this.refreshes = new AnswerRefresh(() => this.refresh(), ports.refreshSignal)
  }
  open(): void {
    this.refreshes.open()
  }
  refresh(): Promise<void> {
    return this.request.load(() => readTaskChanges(this.args, this.parent, this.ports))
  }
  @lazy get comparison(): TaskComparison | null {
    const answer = this.request.answer
    return answer?.kind === 'compared' ? answer : null
  }
  close(): void {
    this.refreshes.close()
    this.request.close()
  }
}
