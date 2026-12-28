/**
 * GIT AS THE CHECKPOINTS RUN IT (POD-17): like `../git/run-git.ts`, plus a scratch index, input on
 * stdin, and output large enough for a repository's list of files. Throws {@link CheckpointGitError}
 * with git's own words.
 *
 * NOTHING OF THE PERSON'S RUNS OR IS WRITTEN: no hook (an index write runs `post-index-change`), no
 * file system monitor, no shared index file, and no `GIT_*` variable that points git elsewhere.
 */
import { spawn } from 'node:child_process'

const TIMEOUT_MS = 120_000
const OUTPUT_MAX_BYTES = 256 * 1024 * 1024
const ERROR_MAX = 2000

export class CheckpointGitError extends Error {
  constructor(
    message: string,
    /** Everything git said, for the lock-file check. */
    readonly output: string,
  ) {
    super(message)
    this.name = 'CheckpointGitError'
  }
}

export interface CheckpointGitOptions {
  /** The scratch index; without it git uses the person's own. */
  readonly index?: string
  readonly input?: string
  readonly env?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
  /** Exit codes that are an answer, not a failure (`check-ignore` says 1 for "none"). */
  readonly okCodes?: readonly number[]
  /** False for the one command that refuses `--literal-pathspecs` (`check-ignore`). */
  readonly literal?: false
  /** The most bytes of stdout; more is a failure. */
  readonly maxBytes?: number
}

const REPO_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_LITERAL_PATHSPECS',
  'GIT_GLOB_PATHSPECS',
  'GIT_ICASE_PATHSPECS',
]

const QUIET_CONFIG = [
  // A folder that is not there: no hook runs, on any platform.
  'core.hooksPath=/podium-no-hooks',
  'core.fsmonitor=false',
  'core.splitIndex=false',
  'core.untrackedCache=false',
  'core.safecrlf=false',
  'core.logAllRefUpdates=false',
  'core.quotePath=false',
  'advice.addEmbeddedRepo=false',
].flatMap((entry) => ['-c', entry])

export async function checkpointGit(
  cwd: string,
  argv: readonly string[],
  options: CheckpointGitOptions = {},
): Promise<string> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
    LANG: 'C',
  }
  for (const name of REPO_VARIABLES) if (options.env?.[name] === undefined) delete env[name]
  if (options.index !== undefined) env.GIT_INDEX_FILE = options.index
  const literal = options.literal === false ? [] : ['--literal-pathspecs']
  const maxBytes = options.maxBytes ?? OUTPUT_MAX_BYTES
  return await new Promise<string>((resolve, reject) => {
    const child = spawn('git', [...literal, ...QUIET_CONFIG, '-C', cwd, ...argv], {
      env,
      windowsHide: true,
      timeout: TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
    })
    const out: Buffer[] = []
    let bytes = 0
    let tooLarge = false
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > maxBytes) {
        tooLarge = true
        child.kill()
      } else out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (err.length < 64 * 1024) err += chunk.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (tooLarge) {
        reject(new CheckpointGitError('The answer from git was too large.', ''))
      } else if (code === 0 || (code !== null && options.okCodes?.includes(code))) {
        resolve(Buffer.concat(out).toString('utf8'))
      } else {
        const said = err.trim()
        reject(
          new CheckpointGitError(
            (said || `git ${argv[0]} ended with ${code ?? 'a signal'}`).slice(-ERROR_MAX),
            said,
          ),
        )
      }
    })
    // A git that ends before it read everything closes the pipe; its exit code says why.
    child.stdin.on('error', () => undefined)
    child.stdin.end(options.input ?? '')
  })
}

/** The entries of a `-z` output. */
export const splitZ = (text: string): string[] => text.split('\0').filter((part) => part !== '')
