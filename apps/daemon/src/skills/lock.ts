/**
 * WHERE THE SKILLS ON THIS MACHINE CAME FROM: the lock files of the `skills` command line program
 * (skills.sh), `~/.agents/.skill-lock.json` and a project's `skills-lock.json`. Podium keeps to
 * their format, so a skill added by either can be updated or removed by the other. An entry's
 * hash also tells whether the files were changed by hand since.
 */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type SkillRepository, skillFolderName } from '@podium/model'
import type { TreeEntry } from './repository'

export type LockEntry = Record<string, unknown>
interface LockFile {
  version: number
  skills: Record<string, LockEntry>
  [more: string]: unknown
}

const GLOBAL_VERSION = 3
const PROJECT_VERSION = 2
const BUSY_MS = 10_000
const STALE_MS = 5_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const lockPath = (place: { home: string; projectPath?: string | undefined }): string =>
  place.projectPath
    ? join(place.projectPath, 'skills-lock.json')
    : process.env.XDG_STATE_HOME
      ? join(process.env.XDG_STATE_HOME, 'skills', '.skill-lock.json')
      : join(place.home, '.agents', '.skill-lock.json')

/** The file, an empty one when there is none, or `undefined` for one Podium must not touch. */
async function readLock(path: string, project: boolean): Promise<LockFile | undefined> {
  const version = project ? PROJECT_VERSION : GLOBAL_VERSION
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { version, skills: {} } : undefined
  }
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value) || !isRecord(value.skills) || value.version !== version) return undefined
    return Object.values(value.skills).every(isRecord) ? (value as LockFile) : undefined
  } catch {
    return undefined
  }
}

/** Every entry, by the folder its skill is kept in. */
export async function lockEntries(
  path: string,
  project: boolean,
): Promise<ReadonlyMap<string, LockEntry>> {
  const entries = Object.entries((await readLock(path, project))?.skills ?? {})
  return new Map(
    entries.flatMap(([name, entry]) => {
      const folder = skillFolderName(name)
      return folder ? [[folder, entry] as const] : []
    }),
  )
}

const sorted = (_key: string, value: unknown): unknown =>
  isRecord(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value

/**
 * Change the file's entries under the program's own mutex file, so an `npx skills` running at the
 * same time loses nothing. False: the file is not one Podium knows, and was left as it is.
 */
export async function updateLock(
  path: string,
  project: boolean,
  change: (skills: Record<string, LockEntry>) => void,
): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true })
  const mutex = `${path}.lock`
  const token = `${process.pid}:${Math.random().toString(16).slice(2)}`
  const until = Date.now() + BUSY_MS
  for (;;) {
    try {
      const handle = await open(mutex, 'wx')
      await handle.writeFile(token)
      await handle.close()
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const held = await lstat(mutex).catch(() => undefined)
      if (held && Date.now() - held.mtimeMs > STALE_MS) await unlink(mutex).catch(() => {})
      else if (Date.now() > until) throw new Error(`${path} is in use by another program.`)
      else await sleep(20)
    }
  }
  try {
    const lock = await readLock(path, project)
    if (!lock) return false
    change(lock.skills)
    const target = await realpath(path).catch(() => path)
    const next = `${target}.${process.pid}.tmp`
    await writeFile(next, `${JSON.stringify(lock, sorted, 2)}\n`)
    await rename(next, target)
    return true
  } finally {
    if ((await readFile(mutex, 'utf8').catch(() => '')) === token) await rm(mutex, { force: true })
  }
}

/** What an added skill's entry says. */
export function lockEntry(
  source: SkillRepository,
  skill: { folder: string; commit: string; treeId: string; hash: string },
  project: boolean,
): LockEntry {
  const from = {
    source: source.label,
    sourceType: source.kind,
    sourceUrl: source.url,
    ...(source.ref ? { ref: source.ref } : {}),
    commit: skill.commit,
    skillPath: skill.folder ? `${skill.folder}/SKILL.md` : 'SKILL.md',
  }
  return project
    ? { ...from, computedHash: skill.hash }
    : { ...from, skillFolderHash: source.kind === 'github' ? skill.treeId : skill.hash }
}

/** Whether an entry came from this repository. */
export const isFrom = (entry: LockEntry, source: SkillRepository): boolean =>
  [source.label, source.url, source.url.replace(/\.git$/, '')].some(
    (name) =>
      name.toLowerCase() === String(entry.source).toLowerCase() ||
      name.toLowerCase() === String(entry.sourceUrl).toLowerCase(),
  )

/** An entry as the page shows it, with what to preview for a newer version. */
export function addedFrom(entry: LockEntry): { label: string; source?: string } | undefined {
  const { source, sourceUrl, sourceType, ref, skillPath } = entry
  if (typeof source !== 'string' || source === '') return undefined
  const at = typeof ref === 'string' && ref ? ref : undefined
  if (sourceType === 'github' && /^[\w.-]+\/[\w.-]+$/.test(source)) {
    const folder = typeof skillPath === 'string' ? skillPath.replace(/\/?SKILL\.md$/i, '') : ''
    // A folder with these in it would not read back as the same address.
    const path = /^[\w./ -]*$/.test(folder) ? encodeURI(folder) : ''
    // A branch with a slash cannot be told from a folder in a page's address.
    const page = `https://github.com/${source}`
    return {
      label: source,
      source: at?.includes('/')
        ? `${page}#${at}`
        : at || path
          ? `${page}/tree/${at ?? 'HEAD'}${path ? `/${path}` : ''}`
          : page,
    }
  }
  if ((sourceType === 'git' || sourceType === 'gitlab') && typeof sourceUrl === 'string')
    return { label: source, source: at ? `${sourceUrl}#${at}` : sourceUrl }
  return { label: source }
}

// The two hashes a lock file may hold
const sha = (kind: 'sha1' | 'sha256', ...parts: (string | Uint8Array)[]): Buffer => {
  const hash = createHash(kind)
  for (const part of parts) hash.update(part)
  return hash.digest()
}

/** Git's id of a folder with these files in it. */
export function treeHash(files: readonly TreeEntry[]): string {
  const kind = files[0]?.sha.length === 64 ? 'sha256' : 'sha1'
  const below = new Map<string, TreeEntry[]>()
  const rows: { sort: string; mode: string; name: string; id: string }[] = []
  for (const file of files) {
    const cut = file.path.indexOf('/')
    if (cut < 0) rows.push({ sort: file.path, mode: file.mode, name: file.path, id: file.sha })
    else {
      const name = file.path.slice(0, cut)
      const inside = below.get(name) ?? []
      inside.push({ ...file, path: file.path.slice(cut + 1) })
      below.set(name, inside)
    }
  }
  for (const [name, inside] of below)
    rows.push({ sort: `${name}/`, mode: '40000', name, id: treeHash(inside) })
  rows.sort((a, b) => Buffer.compare(Buffer.from(a.sort), Buffer.from(b.sort)))
  const body = Buffer.concat(
    rows.flatMap(({ mode, name, id }) => [
      Buffer.from(`${mode} ${name}\0`),
      Buffer.from(id, 'hex'),
    ]),
  )
  return sha(kind, `tree ${body.length}\0`, body).toString('hex')
}

interface LocalFile {
  readonly path: string
  readonly mode: string
  readonly content: Buffer
}

/** Every file of a folder on this machine; a file manager's droppings are not part of it. */
async function localFiles(dir: string, prefix = ''): Promise<LocalFile[]> {
  const files: LocalFile[] = []
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '.git') continue
    const path = `${prefix}${entry.name}`
    const full = join(dir, path)
    if (entry.isDirectory()) files.push(...(await localFiles(dir, `${path}/`)))
    else if (entry.isSymbolicLink())
      files.push({ path, mode: '120000', content: Buffer.from(await readlink(full)) })
    else if (entry.isFile()) {
      const runs = ((await lstat(full)).mode & constants.S_IXUSR) !== 0
      files.push({ path, mode: runs ? '100755' : '100644', content: await readFile(full) })
    }
  }
  return files
}

/** Git's id of a folder on this machine. */
export const localTreeHash = async (dir: string): Promise<string> =>
  treeHash(
    (await localFiles(dir)).map(({ path, mode, content }) => ({
      path,
      mode,
      sha: sha('sha1', `blob ${content.length}\0`, content).toString('hex'),
    })),
  )

/** The `skills` program's own hash of a folder, for the entries that hold one. */
export async function skillsHash(dir: string): Promise<string> {
  const skipped = (path: string): boolean =>
    path
      .split('/')
      .some((part, i, all) =>
        i < all.length - 1
          ? ['.git', '__pycache__', '__pypackages__'].includes(part)
          : part === 'metadata.json',
      )
  const files = (await localFiles(dir))
    .filter(({ path, mode }) => mode !== '120000' && !skipped(path))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
  const parts = files.flatMap(({ path, content }) => {
    const text =
      content.includes(0) || !content.includes('\r\n')
        ? content
        : Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
    return [path, '\0', String(text.length), '\0', text]
  })
  return sha('sha256', ...parts).toString('hex')
}

/** Whether a folder still holds what its entry says was added. */
export async function isUnchanged(entry: LockEntry, dir: string): Promise<boolean> {
  const hash = entry.computedHash ?? entry.skillFolderHash
  if (typeof hash !== 'string') return false
  return hash === (hash.length === 40 ? await localTreeHash(dir) : await skillsHash(dir))
}
