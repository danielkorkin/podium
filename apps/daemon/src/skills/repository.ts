/**
 * A REPOSITORY OF SKILLS, FETCHED TO LOOK AT OR ADD FROM.
 *
 * The machine's own git gets one commit without its history or files, so its list is quick even
 * for a large repository; only the files asked for are downloaded after that. Nothing in the
 * repository runs: git makes no links, runs no hooks, asks nothing on a terminal, and takes
 * https and ssh addresses only. The folder it is in is deleted when `use` returns.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { type SkillRepository, skillFolderName } from '@podium/model'
import { skillFrontmatter } from './frontmatter'

/** What one skill may hold, as the `skills` command line program limits a download. */
export const SKILL_FILES_MAX = 1000
export const SKILL_BYTES_MAX = 25 * 1024 * 1024
/** Skills read from one repository. */
export const REPOSITORY_SKILLS_MAX = 500
const FETCH_MS = 80_000

export class RepositoryError extends Error {
  constructor(
    readonly reason: 'download' | 'not-found' | 'too-large',
    message: string,
  ) {
    super(message)
  }
}

export interface TreeEntry {
  readonly mode: string
  readonly sha: string
  readonly path: string
}
export interface RepositorySkill {
  readonly name: string
  readonly description: string
  /** Its folder in the repository; empty: the repository itself. */
  readonly folder: string
}

export interface FetchedRepository {
  readonly source: SkillRepository
  readonly commit: string
  /** The skill folders below the source's path, before their names are read. */
  readonly folders: readonly string[]
  skills(folders: readonly string[]): Promise<RepositorySkill[]>
  /** The files of one skill, relative to its folder, without the links in it. */
  files(folder: string): readonly TreeEntry[]
  links(folder: string): number
  /** Git's own id of the folder, as a lock file records it. */
  treeId(folder: string): Promise<string>
  /** Download one skill's files; where they are now. */
  checkout(folder: string): Promise<string>
}

export interface RepositoryOptions {
  readonly signal: AbortSignal
  /** Take this commit, not the newest one. */
  readonly commit?: string
  /** The addresses git may use; tests add `file`. */
  readonly protocols?: string
}

/** Skills in `skills` folders first, then the ones nearest the top. */
function order(a: string, b: string): number {
  const rank = (path: string): number =>
    path === '' ? 0 : path.startsWith('skills/') ? 1 : path.startsWith('.') ? 3 : 2
  return (
    rank(a) - rank(b) ||
    a.split('/').length - b.split('/').length ||
    a.localeCompare(b, 'en', { numeric: true })
  )
}

/** The skill folders among these files. A skill's own subfolders are part of it. */
export function skillFoldersIn(paths: readonly string[], under = ''): string[] {
  const folders = paths
    .filter((path) => path === 'SKILL.md' || path.endsWith('/SKILL.md'))
    .map((path) => (path === 'SKILL.md' ? '' : posix.dirname(path)))
    .filter((folder) => !under || folder === under || folder.startsWith(`${under}/`))
    .filter((folder) => !folder.split('/').includes('node_modules'))
  const all = new Set(folders)
  return folders
    .filter((folder) => {
      const parts = folder.split('/')
      // The repository's own SKILL.md does not swallow the skills beside it.
      return !parts.some((_, i) => i > 0 && all.has(parts.slice(0, i).join('/')))
    })
    .sort(order)
}

function run(
  cwd: string,
  args: readonly string[],
  options: RepositoryOptions,
  stdin?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [
        ...['-c', 'core.symlinks=false', '-c', 'core.hooksPath=/dev/null'],
        ...['-c', 'core.autocrlf=false', '-c', 'core.longpaths=true'],
        '--literal-pathspecs',
        ...args,
      ],
      {
        cwd,
        signal: options.signal,
        timeout: FETCH_MS,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_DIR: join(cwd, '.git'),
          GIT_WORK_TREE: cwd,
          GIT_ALLOW_PROTOCOL: options.protocols ?? 'https:ssh',
          GIT_TERMINAL_PROMPT: '0',
          GCM_INTERACTIVE: 'never',
          GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes',
          LC_ALL: 'C',
        },
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        if (options.signal.aborted) return reject(options.signal.reason)
        const said = String(stderr).trim() || error.message
        reject(new RepositoryError('download', error.killed ? 'It took too long.' : said))
      },
    )
    child.stdin?.once('error', () => undefined)
    child.stdin?.end(stdin ?? '')
  })
}

/** Git's words for a person, without its progress and hints. */
function fetchFailure(error: unknown, source: SkillRepository): unknown {
  if (!(error instanceof RepositoryError)) return error
  const { message } = error
  if (/couldn't find remote ref/i.test(message))
    return new RepositoryError('not-found', `${source.label} has no branch or tag “${source.ref}”.`)
  if (
    /repository .*not found|could not read (?:username|password)|authentication failed|permission denied|does not exist/i.test(
      message,
    )
  )
    return new RepositoryError(
      'download',
      `Podium could not open ${source.label}. It does not exist, or git on this machine is not signed in to it.`,
    )
  const fatal = message.split('\n').filter((line) => /^(?:fatal|error):/.test(line))
  return new RepositoryError('download', (fatal.join(' ') || message).slice(0, 500))
}

/** Fetch `source`, hand it to `use`, and delete it again. */
export async function withRepository<T>(
  source: SkillRepository,
  options: RepositoryOptions,
  use: (repository: FetchedRepository) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'podium-skills-'))
  const git = (args: readonly string[], stdin?: string) => run(dir, args, options, stdin)
  try {
    await git(['init', '--quiet'])
    await git(['remote', 'add', 'origin', source.url])
    try {
      await git([
        ...['fetch', '--quiet', '--no-tags', '--depth=1', '--filter=blob:none'],
        ...['origin', options.commit ?? source.ref ?? 'HEAD'],
      ])
    } catch (error) {
      throw fetchFailure(error, source)
    }
    const commit = (await git(['rev-parse', 'FETCH_HEAD^{commit}'])).trim()
    if (options.commit && options.commit !== commit)
      throw new RepositoryError('not-found', 'The repository has changed. Look at it again.')
    const entries = (await git(['ls-tree', '-r', '-z', commit]))
      .split('\0')
      .flatMap((line): TreeEntry[] => {
        const [, mode, type, sha, path] = /^(\d+) (\w+) (\w+)\t([\s\S]+)$/.exec(line) ?? []
        return type === 'blob' && mode && sha && path ? [{ mode, sha, path }] : []
      })
    const inside = (folder: string): TreeEntry[] =>
      entries.flatMap((entry) => {
        if (folder === '') return [entry]
        return entry.path.startsWith(`${folder}/`)
          ? [{ ...entry, path: entry.path.slice(folder.length + 1) }]
          : []
      })
    const isLink = (entry: TreeEntry): boolean => entry.mode === '120000'
    const files = (folder: string) => inside(folder).filter((entry) => !isLink(entry))
    const ids = new Map(entries.map((entry) => [entry.path, entry.sha]))
    const take = async (paths: readonly string[]): Promise<void> => {
      // All in one request: a checkout alone asks for each missing file by itself.
      const missing = [...new Set(paths.flatMap((path) => ids.get(path) ?? []))]
      try {
        await git(
          [
            ...['-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '--quiet', '--no-tags'],
            ...['--no-write-fetch-head', '--depth=1', '--filter=blob:none', '--stdin', 'origin'],
          ],
          `${missing.join('\n')}\n`,
        )
      } catch {
        // A server or a git that cannot: the checkout still gets them, more slowly.
        options.signal.throwIfAborted()
      }
      await git(
        ['checkout', '--quiet', commit, '--pathspec-from-file=-', '--pathspec-file-nul'],
        paths.join('\0'),
      )
    }
    const at = (folder: string, file = '') => join(dir, ...folder.split('/'), file)
    return await use({
      source,
      commit,
      folders: skillFoldersIn(
        entries.filter((entry) => !isLink(entry)).map((entry) => entry.path),
        source.path,
      ),
      skills: async (folders) => {
        if (folders.length === 0) return []
        await take(folders.map((folder) => posix.join(folder, 'SKILL.md')))
        const seen = new Set<string>()
        const skills: RepositorySkill[] = []
        for (const folder of folders) {
          const front = skillFrontmatter(await readFile(at(folder, 'SKILL.md'), 'utf8'))
          const name = front.name ?? posix.basename(folder || source.url.replace(/\.git$/, ''))
          const key = skillFolderName(name)
          // The first of a name counts, as it does for the `skills` program.
          if (!key || seen.has(key) || name.length > 128) continue
          seen.add(key)
          skills.push({ name, description: front.description ?? '', folder })
        }
        return skills
      },
      files,
      links: (folder) => inside(folder).filter(isLink).length,
      treeId: async (folder) =>
        (await git(['rev-parse', folder ? `${commit}:${folder}` : `${commit}^{tree}`])).trim(),
      checkout: async (folder) => {
        const wanted = files(folder)
        if (wanted.length > SKILL_FILES_MAX)
          throw new RepositoryError('too-large', `It has ${wanted.length} files.`)
        await take(wanted.map((file) => posix.join(folder, file.path)))
        let bytes = 0
        for (const file of wanted) bytes += (await stat(at(folder, file.path))).size
        if (bytes > SKILL_BYTES_MAX)
          throw new RepositoryError('too-large', `It is ${Math.ceil(bytes / 1048576)} MB.`)
        return at(folder)
      },
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The skill a person or a catalogue named: by its folder, its name, or its folder's name. */
export function findSkill<S extends RepositorySkill>(
  skills: readonly S[],
  wanted: string,
): S | undefined {
  const key = skillFolderName(wanted)
  return (
    skills.find((skill) => skill.folder === wanted) ??
    skills.find((skill) => skill.name === wanted) ??
    skills.find((skill) => skillFolderName(skill.name) === key) ??
    skills.find((skill) => skillFolderName(posix.basename(skill.folder)) === key)
  )
}
