/** A checkout's local and remote branches, from git's own refs. Nothing is fetched or locked. */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  GIT_BRANCHES_MAX,
  type GitBranchWire,
  MACHINE_QUERY_KINDS as K,
  machineQueryAnswerBytes,
  type QueryAnswer,
} from '@podium/protocol'
import { QueryFailure } from './machine-queries/kinds'

const execFileAsync = promisify(execFile)

const FIELDS = [
  'refname',
  'symref',
  'HEAD',
  'objectname',
  'committerdate:iso-strict',
  'authorname',
  'upstream',
  'upstream:track,nobracket',
  'worktreepath',
  'contents:subject',
] as const
/** Room for the symbolic refs (`origin/HEAD`, one for each remote) that are dropped afterwards. */
const SYMBOLIC_REFS = 100
const TEXT_MAX_CHARS = 500

const shortName = (ref: string): string => ref.replace(/^refs\/(?:heads|remotes)\//, '')
const cut = (value: string): string =>
  value.slice(0, TEXT_MAX_CHARS).replace(/[\ud800-\udbff]$/, '')

/** Every field ends with a NUL, so no name, path or subject can be read as a separator. */
export function parseBranches(stdout: string): GitBranchWire[] {
  const parts = stdout.split('\0')
  const branches: GitBranchWire[] = []
  for (let at = 0; at + FIELDS.length < parts.length; at += FIELDS.length) {
    const [ref, symref, head, sha, committedAt, author, upstream, track, worktree, subject] =
      parts.slice(at, at + FIELDS.length) as [
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
        string,
      ]
    if (symref !== '') continue
    // git ends each ref with a newline, which lands before the next one's name.
    const refname = ref.replace(/^\r?\n/, '')
    const upstreamGone = track === 'gone'
    const against = (word: string) => {
      if (upstream === '' || upstreamGone) return null
      return Number(track.match(new RegExp(`${word} (\\d+)`))?.[1] ?? 0)
    }
    branches.push({
      name: shortName(refname),
      remote: refname.startsWith('refs/remotes/'),
      current: head === '*',
      sha,
      subject: cut(subject),
      author: cut(author),
      committedAt,
      upstream: shortName(upstream) || null,
      upstreamGone,
      ahead: against('ahead'),
      behind: against('behind'),
      worktreePath: worktree || null,
    })
  }
  return branches
}

export async function readGitBranches(
  cwd: string,
  signal: AbortSignal,
): Promise<QueryAnswer<typeof K.gitBranches>> {
  let stdout: string
  try {
    ;({ stdout } = await execFileAsync(
      'git',
      [
        '-C',
        cwd,
        '--no-optional-locks',
        'for-each-ref',
        '--sort=-committerdate',
        `--count=${GIT_BRANCHES_MAX + 1 + SYMBOLIC_REFS}`,
        `--format=${FIELDS.map((field) => `%(${field})%00`).join('')}`,
        'refs/heads',
        'refs/remotes',
      ],
      {
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 32 * 1024 * 1024,
        signal,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_NO_LAZY_FETCH: '1',
          LC_ALL: 'C',
          LANG: 'C',
        },
      },
    ))
  } catch (error) {
    signal.throwIfAborted()
    const failure = error as { killed?: boolean; stderr?: unknown }
    const said = String(failure.stderr ?? '').trim()
    throw new QueryFailure(
      failure.killed === true
        ? 'git took too long to list the branches.'
        : cut(said) || 'git could not list the branches.',
    )
  }
  const all = parseBranches(stdout)
  const branches = all.slice(0, GIT_BRANCHES_MAX)
  // Only a thousand extreme names and paths come near the kind's limit.
  while (machineQueryAnswerBytes(branches) > K.gitBranches.maxAnswerBytes - 1024) branches.pop()
  return { branches, more: branches.length < all.length }
}
