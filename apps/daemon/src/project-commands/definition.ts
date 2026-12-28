/**
 * WHAT A PROJECT MAY RUN IN A WORKTREE NOW (POD-18).
 *
 * {@link resolveProjectCommands} is the ONE way to a project's setup, run, test and teardown
 * commands. It reads `.podium/project.json` from the worktree itself, lays the person's overrides
 * over it, hashes that definition with every repository file a command names directly, and hands
 * out the commands only when the person approved exactly that hash. Call it immediately before
 * each run, and never read the file for its commands any other way: an agent can edit the file.
 *
 * What the hash does not cover: code a command runs without naming its file (a package script, an
 * install script of a dependency). The approval screen says so.
 */
import { createHash } from 'node:crypto'
import { open, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  approvalContent,
  effectiveProjectCommands,
  isCheckoutRelativePath,
  isEmptyProjectCommands,
  PROJECT_COMMANDS_FILE,
  PROJECT_COMMANDS_FILE_MAX_BYTES,
  type ProjectCommand,
  type ProjectCommands,
  type ProjectCommandsGrant,
  type ProjectCommandsReview,
  type ProjectScript,
  parseProjectCommandsFile,
} from '@podium/protocol'
import { type GitRunner, runGit } from '../git/run-git'
import { resolveInsideCheckout } from './checkout-path'

export type ResolvedProjectCommands =
  /** The project declares nothing. */
  | { readonly state: 'none' }
  /** The file does not read; `error` is a sentence for a person. Nothing may run. */
  | { readonly state: 'invalid'; readonly error: string }
  /** The person has not approved this content. Nothing may run. */
  | { readonly state: 'needs-approval'; readonly review: ProjectCommandsReview }
  | {
      readonly state: 'approved'
      readonly commands: ProjectCommands
      readonly review: ProjectCommandsReview
    }

/** The most scripts one definition may name. */
const SCRIPTS_MAX = 50
/** The most words looked at as possible file names. */
const CANDIDATES_MAX = 2000

const invalid = (error: string): ResolvedProjectCommands => ({
  state: 'invalid',
  error: `${PROJECT_COMMANDS_FILE} cannot be used: ${error}.`,
})

/** Whether the worktree has a project file at all. */
export async function hasProjectCommandsFile(worktreePath: string): Promise<boolean> {
  return (
    (await stat(join(worktreePath, PROJECT_COMMANDS_FILE)).catch(() => undefined)) !== undefined
  )
}

/** The committed file's text; `undefined` when there is none. */
async function readDefinitionFile(
  worktreePath: string,
): Promise<{ text?: string } | { error: string }> {
  if (!(await hasProjectCommandsFile(worktreePath))) return {}
  const path = await resolveInsideCheckout(worktreePath, PROJECT_COMMANDS_FILE)
  if (path === undefined) return { error: 'it is not a plain file inside the checkout' }
  const handle = await open(path, 'r')
  try {
    if ((await handle.stat()).size > PROJECT_COMMANDS_FILE_MAX_BYTES) {
      return { error: 'it is larger than 64 KB' }
    }
    return { text: await handle.readFile('utf8') }
  } finally {
    await handle.close()
  }
}

/** The words and quoted texts of a shell line that could name a file, as checkout paths. */
function wordsOf(line: string): string[] {
  const quoted = [...line.matchAll(/"([^"]*)"|'([^']*)'/gu)].map(
    (match) => match[1] ?? match[2] ?? '',
  )
  return [...line.split(/[\s;|&()<>"'`=]+/u), ...quoted]
    .map((word) => word.replaceAll('\\', '/').replace(/^(?:\.\/)+/u, ''))
    .filter((word) => isCheckoutRelativePath(word))
}

const linesOf = (command: ProjectCommand | undefined): readonly string[] =>
  command ? [...command.posix, ...command.windows] : []

/**
 * The repository files the commands name directly, each with its hash. A word counts when it names
 * a file from the worktree's root, or from a folder the same command names (`cd api && ./up.sh`).
 * Files git ignores are build products, and an untracked file of the copy list is a person's own:
 * neither is a repository script.
 */
async function namedScripts(
  worktreePath: string,
  commands: ProjectCommands,
  git: GitRunner,
): Promise<ProjectScript[] | { error: string }> {
  const candidates = new Set<string>()
  for (const line of [commands.setup, commands.run, commands.test, commands.teardown].flatMap(
    linesOf,
  )) {
    const words = wordsOf(line)
    const folders: string[] = []
    for (const word of words) {
      if ((await stat(join(worktreePath, word)).catch(() => undefined))?.isDirectory()) {
        folders.push(word)
      } else candidates.add(word)
    }
    for (const folder of folders) for (const word of words) candidates.add(`${folder}/${word}`)
    if (candidates.size > CANDIDATES_MAX) return { error: 'its commands are too long to check' }
  }
  const files: string[] = []
  for (const path of candidates) {
    if ((await stat(join(worktreePath, path)).catch(() => undefined))?.isFile()) files.push(path)
  }
  if (files.length === 0) return []
  const list = async (...which: string[]): Promise<Set<string> | undefined> => {
    const res = await git(
      ['--literal-pathspecs', 'ls-files', '-z', ...which, '--', ...files],
      worktreePath,
    )
    return res.ok ? new Set(res.stdout.split('\0').filter(Boolean)) : undefined
  }
  const tracked = await list('--cached')
  const untracked = await list('--others', '--exclude-standard')
  if (!tracked || !untracked) return { error: 'git could not list the files its commands name' }
  // `ls-files` answers in the case git holds; a disk that ignores case found the file by another.
  const lower = (paths: Iterable<string>): Set<string> =>
    new Set([...paths].map((path) => path.toLowerCase()))
  const trackedNames = lower(tracked)
  const untrackedNames = lower(untracked)
  const copied = lower(commands.copy)
  const named = files.filter((path) => {
    const name = path.toLowerCase()
    return trackedNames.has(name) || (untrackedNames.has(name) && !copied.has(name))
  })
  if (named.length > SCRIPTS_MAX) return { error: `its commands name over ${SCRIPTS_MAX} files` }
  const scripts: ProjectScript[] = []
  for (const path of named.sort()) {
    const bytes = await readFile(join(worktreePath, path))
    // One hash for a checkout with either line ending, so an approval holds on every system.
    const text = Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
    scripts.push({ path, sha256: createHash('sha256').update(text).digest('hex') })
  }
  return scripts
}

export interface ResolveProjectCommandsInput {
  readonly worktreePath: string
  /** What the person approved, and their overrides, as the server sent them. */
  readonly grant: ProjectCommandsGrant
  /** The real git by default. */
  readonly git?: GitRunner
}

/** The project's commands in this worktree, when the person approved them as they are now. */
export async function resolveProjectCommands(
  input: ResolveProjectCommandsInput,
): Promise<ResolvedProjectCommands> {
  const { worktreePath, grant } = input
  const read = await readDefinitionFile(worktreePath)
  if ('error' in read) return invalid(read.error)
  const parsed = read.text === undefined ? undefined : parseProjectCommandsFile(read.text)
  if (parsed && !parsed.ok) return invalid(parsed.error)
  const commands = effectiveProjectCommands(parsed?.file, grant.overrides)
  if (isEmptyProjectCommands(commands)) return { state: 'none' }
  const scripts = await namedScripts(worktreePath, commands, input.git ?? runGit)
  if ('error' in scripts) return invalid(scripts.error)
  const hash = createHash('sha256').update(approvalContent(commands, scripts)).digest('hex')
  const review: ProjectCommandsReview = {
    hash,
    commands,
    scripts,
    ...(parsed?.ignored.length ? { ignored: [...parsed.ignored] } : {}),
    ...(grant.overrides && Object.keys(grant.overrides).length > 0 ? { overridden: true } : {}),
  }
  return grant.approved.includes(hash)
    ? { state: 'approved', commands, review }
    : { state: 'needs-approval', review }
}

/** A command's lines on this machine's system; empty when it has none here. */
export const linesHere = (
  command: ProjectCommand | undefined,
  platform: NodeJS.Platform = process.platform,
): readonly string[] => (command ? (platform === 'win32' ? command.windows : command.posix) : [])
