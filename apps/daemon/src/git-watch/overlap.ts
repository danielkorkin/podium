/**
 * WHICH FILES A WORKTREE CHANGES, AND WHETHER TWO COMMITS WOULD CONFLICT (POD-22).
 *
 * {@link readWorktreeChanges} runs with the git state probe, on the signals that already ask for
 * one: a turn's end, a commit, a moved parent branch. Nothing here has a timer. It costs two git
 * processes on a clean worktree and three on one with uncommitted files.
 *
 * {@link compareCommits} runs only for pairs the server found changing the same files. The pairs
 * run one after another, so many overlaps never become many git processes at once.
 *
 * Everything is a read. `merge-tree` has to store the merged trees somewhere, so it writes to a
 * folder that is removed afterwards and only reads the repository's own objects.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  type GitProbeTarget,
  type GitWorktreeChanges,
  isGeneratedPath,
  WORKTREE_CHANGES_MAX,
} from '@podium/model'
import type {
  GitOverlapAnswer,
  GitOverlapPairAnswer,
  GitOverlapRequest,
} from '@podium/protocol/daemon'

interface GitResult {
  /** The exit status, or -1 when git did not run to its end. */
  readonly code: number
  readonly stdout: string
}

function git(
  cwd: string,
  argv: readonly string[],
  options: { signal?: AbortSignal; input?: string; env?: Record<string, string> } = {},
): Promise<GitResult> {
  return new Promise((done) => {
    const child = execFile(
      'git',
      ['-C', cwd, '--no-optional-locks', '--literal-pathspecs', ...argv],
      {
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 32 * 1024 * 1024,
        signal: options.signal,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_NO_LAZY_FETCH: '1',
          LC_ALL: 'C',
          LANG: 'C',
          ...options.env,
        },
      },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : -1
        done({ code, stdout })
      },
    )
    // git may exit before it reads its input; its exit status says what happened.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input ?? '')
  })
}

/** NUL-separated paths: a name may hold anything else, a newline included. */
const paths = (stdout: string): string[] => stdout.split('\0').filter((path) => path !== '')

/** At most {@link WORKTREE_CHANGES_MAX}, in order; generated files are the first to go. */
function capped(list: Iterable<string>): { files: string[]; cut: boolean } {
  const all = [...new Set(list)].filter((path) => path.length <= 4096).sort()
  if (all.length <= WORKTREE_CHANGES_MAX) return { files: all, cut: false }
  const written = all.filter((path) => !isGeneratedPath(path))
  return {
    files: written.slice(0, WORKTREE_CHANGES_MAX),
    cut: written.length > WORKTREE_CHANGES_MAX,
  }
}

/**
 * The files `target`'s worktree changes. `undefined` when git cannot say, which is not the same as
 * no files: the server then keeps what it knew.
 */
export async function readWorktreeChanges(
  target: Pick<GitProbeTarget, 'cwd' | 'parentBranch' | 'landingBranch'>,
  dirty: boolean,
  signal?: AbortSignal,
): Promise<GitWorktreeChanges | undefined> {
  const { cwd } = target
  const at = await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { signal })
  const head = at.stdout.trim()
  if (at.code !== 0 || head === '') return undefined

  // A stacked branch is measured from the branch it was cut from. Once that one has landed and
  // this one was rebased, the landing branch is the nearer start. A file the task itself changed
  // differs from both, so only those count.
  const bases = new Set(
    [target.parentBranch, target.landingBranch].filter((ref): ref is string => Boolean(ref)),
  )
  let committed: string[] | undefined
  for (const base of bases) {
    const diff = await git(
      cwd,
      ['diff', '--name-only', '--no-renames', '--no-ext-diff', '-z', `${base}...${head}`, '--'],
      { signal },
    )
    if (diff.code !== 0) continue
    const changed = new Set(paths(diff.stdout))
    committed = committed?.filter((path) => changed.has(path)) ?? [...changed]
  }
  if (committed === undefined) return undefined

  let uncommitted: string[] = []
  if (dirty) {
    const status = await git(
      cwd,
      ['status', '--porcelain=v1', '--no-renames', '--untracked-files=all', '-z'],
      { signal },
    )
    if (status.code !== 0) return undefined
    // `XY path`: two status letters and a space before each path.
    uncommitted = paths(status.stdout).map((entry) => entry.slice(3))
  }
  const commits = capped(committed)
  const edits = capped(uncommitted)
  return {
    head,
    committed: commits.files,
    uncommitted: edits.files,
    ...(commits.cut || edits.cut ? { cut: true } : {}),
  }
}

/** The commit both sides have in common, or `undefined` when a commit is not here. */
async function commonCommit(
  cwd: string,
  pair: { ours: string; theirs: string },
  signal: AbortSignal,
): Promise<string | undefined> {
  const base = await git(cwd, ['merge-base', pair.ours, pair.theirs], { signal })
  return base.code === 0 ? base.stdout.trim() : undefined
}

/** The files a merge of the two would stop at, or `null` when git could not try (before 2.38). */
async function conflictsOf(
  cwd: string,
  pair: { ours: string; theirs: string },
  env: Record<string, string>,
  signal: AbortSignal,
): Promise<string[] | null> {
  const merge = await git(
    cwd,
    ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', pair.ours, pair.theirs],
    { signal, env },
  )
  if (merge.code === 0) return []
  // 1 is "merged with conflicts": the tree's id, then each file with one.
  return merge.code === 1 ? paths(merge.stdout).slice(1) : null
}

/** Compare each pair in turn, asking git only about the files both tasks change. */
export async function compareCommits(
  request: GitOverlapRequest,
  signal: AbortSignal,
): Promise<GitOverlapAnswer> {
  const { cwd } = request
  const pairs: (GitOverlapPairAnswer | null)[] = []
  const objects = await git(cwd, ['rev-parse', '--git-path', 'objects'], { signal })
  const scratch = await mkdtemp(join(tmpdir(), 'podium-overlap-'))
  try {
    const env = {
      GIT_OBJECT_DIRECTORY: scratch,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: resolve(cwd, objects.stdout.trim()),
    }
    for (const pair of request.pairs) {
      signal.throwIfAborted()
      const base = await commonCommit(cwd, pair, signal)
      if (base === undefined) {
        pairs.push(null)
        continue
      }
      const changedSince = async (commit: string): Promise<string[] | undefined> => {
        if (commit === base) return []
        const diff = await git(
          cwd,
          [
            'diff',
            '--name-only',
            '--no-renames',
            '--no-ext-diff',
            '-z',
            base,
            commit,
            '--',
            ...pair.paths,
          ],
          { signal },
        )
        return diff.code === 0 ? paths(diff.stdout) : undefined
      }
      const ours = await changedSince(pair.ours)
      const theirs = await changedSince(pair.theirs)
      if (ours === undefined || theirs === undefined) {
        pairs.push(null)
        continue
      }
      const both = ours.filter((path) => theirs.includes(path))
      // With no file changed on both sides there is nothing to try.
      const conflicts = both.length === 0 ? [] : await conflictsOf(cwd, pair, env, signal)
      const asked = new Set(pair.paths)
      pairs.push({
        ours,
        theirs,
        conflicts: conflicts?.filter((path) => asked.has(path)) ?? null,
      })
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
  return { pairs, generated: await generatedOf(cwd, request, signal) }
}

/** The paths the repository's own attributes call generated. */
async function generatedOf(
  cwd: string,
  request: GitOverlapRequest,
  signal: AbortSignal,
): Promise<string[]> {
  const asked = [...new Set(request.pairs.flatMap((pair) => pair.paths))]
  if (asked.length === 0) return []
  const attributes = await git(cwd, ['check-attr', '-z', '--stdin', 'linguist-generated'], {
    signal,
    input: asked.map((path) => `${path}\0`).join(''),
  })
  if (attributes.code !== 0) return []
  // Triples: the path, the attribute's name, its value.
  const said = attributes.stdout.split('\0')
  const generated: string[] = []
  for (let at = 0; at + 2 < said.length; at += 3) {
    if (said[at + 2] === 'set' || said[at + 2] === 'true') generated.push(said[at] as string)
  }
  return generated
}
