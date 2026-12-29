/**
 * THE CHECKPOINTS OF A CHECKOUT'S FILES (POD-17).
 *
 * A checkpoint is a git commit without a parent whose tree is the checkout's files at one moment:
 * the tracked files as they are on disk, and the untracked files git does not ignore. It is held
 * by the ref `refs/podium/checkpoints/<checkout key>/<checkpoint id>` in the checkout's own
 * repository. There is no database row: the refs are the list, and the commit's message holds the
 * rest (why, when, which session).
 *
 * TAKING ONE CHANGES NOTHING A PERSON SEES. The files are read through a scratch copy of the
 * index; the real index, HEAD and every branch stay as they are. The copy keeps the index's file
 * times, so git reads again only the files that changed. Equal to the newest checkpoint: none is
 * made.
 *
 * WHAT IS LEFT OUT. Ignored files, and untracked files over {@link UNTRACKED_FILE_MAX_BYTES} or
 * past the totals below. A file Podium has no copy of is never overwritten and never deleted: a
 * restore leaves it alone and says so.
 *
 * STORAGE. The newest {@link CHECKPOINTS_KEPT} per checkout are kept; git's own clean-up drops the
 * files only older ones held. The key is a random name in a small file inside the checkout's git
 * folder, which `git worktree remove` deletes, so a new worktree at the same path starts empty.
 * (Git's per-worktree refs, `refs/worktree/`, are not used: `git gc` deletes the objects only they
 * hold.)
 *
 * CLEAN-UP needs two facts: the server ordered the worktree's removal ({@link dropCheckpointsOf}
 * runs after the removal commands only), and git no longer registers it. A folder that is missing
 * proves nothing: its disk may be unmounted, or the folder moved.
 *
 * Callers hold the checkout's lock (`withWorktreePathLock`) around everything that writes.
 */
import { createHash, randomBytes } from 'node:crypto'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  rmdir,
  stat,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  CHECKPOINTS_KEPT,
  type CheckpointFile,
  CheckpointId,
  type CheckpointKeptReason,
  type CheckpointReason,
  CheckpointRecord,
  type CheckpointWire,
} from '@podium/protocol'
import { resolvePathLoosely } from '../git/repo-lock'
import { type CheckpointGitOptions, checkpointGit, splitZ } from './git'

const REF_ROOT = 'refs/podium/checkpoints'
const KEY_FILE = 'podium-checkpoints'
const refOf = (key: string, id: string): string => `${REF_ROOT}/${key}/${id}`
const KEY = /^[0-9a-f]{16}$/

/** The largest untracked file a checkpoint holds. */
export const UNTRACKED_FILE_MAX_BYTES = 10 * 1024 * 1024
/** The most bytes, and files, of untracked files in one checkpoint. */
export const UNTRACKED_TOTAL_MAX_BYTES = 200 * 1024 * 1024
export const UNTRACKED_FILES_MAX = 20_000
/** The most left-out files a checkpoint names; with more, a restore deletes no untracked file. */
const SKIPPED_NAMED_MAX = 2000

const SUBMODULE = '160000'

export interface CheckpointLimits {
  readonly fileBytes: number
  readonly totalBytes: number
  readonly files: number
}
const LIMITS: CheckpointLimits = {
  fileBytes: UNTRACKED_FILE_MAX_BYTES,
  totalBytes: UNTRACKED_TOTAL_MAX_BYTES,
  files: UNTRACKED_FILES_MAX,
}

/** A checkout: its root, its own git folder and the repository's shared one. */
export interface Checkout {
  readonly root: string
  readonly gitDir: string
  readonly commonDir: string
  readonly main: boolean
}

/** The checkout that contains `cwd`; undefined outside a repository or in a bare one. */
export async function checkoutOf(cwd: string): Promise<Checkout | undefined> {
  try {
    const lines = (
      await checkpointGit(cwd, ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'])
    )
      .split('\n')
      .filter((line) => line !== '')
    // An older git prints an option it does not know instead of failing.
    if (lines.length !== 3 || lines.some((line) => line.startsWith('-'))) return undefined
    const [root, gitDir, commonDir] = lines as [string, string, string]
    const own = resolve(cwd, gitDir)
    const common = resolve(cwd, commonDir)
    return { root: resolve(root), gitDir: own, commonDir: common, main: own === common }
  } catch {
    return undefined
  }
}

export interface StoredCheckpoint extends CheckpointWire {
  readonly key: string
  readonly root: string
  readonly tree: string
  readonly skipped: readonly string[]
  /** More files were left out than `skipped` names. */
  readonly skippedMore: boolean
}

export const checkpointToWire = ({
  id,
  at,
  reason,
  sessionId,
  changed,
  approximate,
}: StoredCheckpoint): CheckpointWire => ({
  id,
  at,
  reason,
  ...(sessionId === undefined ? {} : { sessionId }),
  ...(changed === undefined ? {} : { changed }),
  ...(approximate ? { approximate } : {}),
})

// ── The key and the list ─────────────────────────────────────────────────────

async function readKey(gitDir: string): Promise<string | undefined> {
  const text = await readFile(join(gitDir, KEY_FILE), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return ''
      throw error
    },
  )
  return KEY.test(text.trim()) ? text.trim() : undefined
}

async function ensureKey(checkout: Checkout): Promise<string> {
  const held = await readKey(checkout.gitDir)
  if (held) return held
  const key = randomBytes(8).toString('hex')
  await writeFile(join(checkout.gitDir, KEY_FILE), `${key}\n`)
  return key
}

async function refsUnder(checkout: Checkout, prefix: string): Promise<StoredCheckpoint[]> {
  const parts = (
    await checkpointGit(checkout.root, [
      'for-each-ref',
      '--sort=-refname',
      '--format=%(refname)%00%(tree)%00%(contents:body)%00',
      prefix,
    ])
  ).split('\0')
  const found: StoredCheckpoint[] = []
  for (let at = 0; at + 2 < parts.length; at += 3) {
    const [key, last] = (parts[at] ?? '')
      .trim()
      .slice(REF_ROOT.length + 1)
      .split('/')
    const id = CheckpointId.safeParse(last)
    let json: unknown
    try {
      json = JSON.parse(parts[at + 2] ?? '')
    } catch {
      continue
    }
    const meta = CheckpointRecord.safeParse(json)
    if (!key || !id.success || !meta.success) continue
    const { v: _v, skippedMore, ...rest } = meta.data
    found.push({
      id: id.data,
      key,
      tree: parts[at + 1] ?? '',
      ...rest,
      skippedMore: skippedMore === true,
    })
  }
  return found
}

/** The checkout's checkpoints, newest first. */
export async function listCheckpoints(checkout: Checkout): Promise<StoredCheckpoint[]> {
  const key = await readKey(checkout.gitDir)
  return key ? await refsUnder(checkout, `${REF_ROOT}/${key}/`) : []
}

/**
 * After the server's order to remove the worktree at `root`: drop its checkpoints, if git no longer
 * registers it. `repoPath` is any folder of the repository. Answers how many went.
 */
export async function dropCheckpointsOf(repoPath: string, root: string): Promise<number> {
  const checkout = await checkoutOf(repoPath)
  if (!checkout) return 0
  // The refs first, then the keys: a key is written before its first ref, so a checkout that
  // appears meanwhile is never taken for one that is gone.
  const held = await refsUnder(checkout, `${REF_ROOT}/`)
  if (held.length === 0) return 0
  const linked = join(checkout.commonDir, 'worktrees')
  const names = await readdir(linked).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const keys = new Set<string | undefined>(
    await Promise.all(
      [checkout.commonDir, ...names.map((name) => join(linked, name))].map(readKey),
    ),
  )
  const path = await resolvePathLoosely(root)
  const gone: string[] = []
  for (const one of held) {
    if (!keys.has(one.key) && (await resolvePathLoosely(one.root)) === path)
      gone.push(refOf(one.key, one.id))
  }
  await deleteRefs(checkout.root, gone)
  return gone.length
}

async function deleteRefs(cwd: string, refs: readonly string[]): Promise<void> {
  if (refs.length === 0) return
  await checkpointGit(cwd, ['update-ref', '--stdin'], {
    input: refs.map((ref) => `delete ${ref}\n`).join(''),
  })
}

// ── Reading the files ────────────────────────────────────────────────────────

/** The checkout's files at one moment, as a git tree. */
export interface CapturedFiles {
  readonly tree: string
  readonly skipped: readonly string[]
  readonly skippedMore: boolean
}

async function withScratch<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'podium-checkpoint-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Untracked files too large or too many for the tree, by what tells two writes of one apart. */
type LeftOut = ReadonlyMap<string, string>

/**
 * Read the checkout's files into a tree. The blobs go into the repository, or where `env` says:
 * a query must not change the machine, so it sends them to a scratch folder.
 */
async function captureInto(
  checkout: Checkout,
  scratch: string,
  options: {
    limits?: CheckpointLimits
    env?: Readonly<Record<string, string>>
    signal?: AbortSignal
    /** Files left out of the tree, by their path in the checkout. */
    without?: readonly string[]
  },
): Promise<CapturedFiles & { left: LeftOut }> {
  const limits = options.limits ?? LIMITS
  const { root } = checkout
  const index = join(scratch, 'index')
  const git = (argv: readonly string[], more: CheckpointGitOptions = {}) =>
    checkpointGit(root, argv, {
      index,
      ...(options.env ? { env: options.env } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...more,
    })
  const real = join(checkout.gitDir, 'index')
  const found = await stat(real).catch(() => undefined)
  if (found) {
    await copyFile(real, index)
    // Git trusts a file whose time is before the index's own. The copy must not look newer than
    // the original, or an edit in the same moment as the last index write would be missed.
    const time = Math.floor(found.mtimeMs / 1000)
    await utimes(index, time, time)
  } else {
    await git(['read-tree', '--empty'])
  }
  await git(['add', '--update'])
  const untracked = splitZ(await git(['ls-files', '--others', '--exclude-standard', '-z']))
  const add: string[] = []
  const skipped: string[] = []
  const left = new Map<string, string>()
  let bytes = 0
  for (const path of untracked) {
    // `folder/`: a repository of its own inside this one.
    const info = path.endsWith('/') ? undefined : await lstat(join(root, path)).catch(() => null)
    // It went away meanwhile.
    if (info === null) continue
    if (
      info === undefined ||
      !(info.isFile() || info.isSymbolicLink()) ||
      info.size > limits.fileBytes ||
      bytes + info.size > limits.totalBytes ||
      add.length >= limits.files
    ) {
      skipped.push(path)
      left.set(path, info ? `${info.size} ${info.mtimeMs}` : '')
      continue
    }
    bytes += info.size
    add.push(path)
  }
  if (add.length > 0) {
    await git(['update-index', '-z', '--add', '--remove', '--replace', '--stdin'], {
      input: `${add.join('\0')}\0`,
    })
  }
  if (options.without?.length) {
    await git(['update-index', '-z', '--force-remove', '--stdin'], {
      input: `${options.without.join('\0')}\0`,
    })
  }
  return {
    tree: (await git(['write-tree'])).trim(),
    skipped: skipped.slice(0, SKIPPED_NAMED_MAX),
    skippedMore: skipped.length > SKIPPED_NAMED_MAX,
    left,
  }
}

interface RawChange {
  readonly path: string
  readonly status: 'A' | 'M' | 'D'
  readonly submodule: boolean
}

/** What turns tree `from` into tree `to`. */
async function changesBetween(
  root: string,
  from: string,
  to: string,
  paths: readonly string[] = [],
  options: CheckpointGitOptions = {},
): Promise<RawChange[]> {
  const parts = splitZ(
    await checkpointGit(
      root,
      ['diff-tree', '-r', '-z', '--raw', '--no-renames', from, to, '--', ...paths],
      options,
    ),
  )
  const changes: RawChange[] = []
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const [before, after, , , status] = (parts[at] ?? '').replace(/^:/, '').split(' ')
    changes.push({
      path: parts[at + 1] ?? '',
      // `T`, a file that became a link, is a change of the file.
      status: status === 'A' || status === 'D' ? status : 'M',
      submodule: before === SUBMODULE || after === SUBMODULE,
    })
  }
  return changes
}

/** What makes git write its objects to a folder in `scratch`, so none is left in the repository. */
async function ownObjects(
  checkout: Checkout,
  scratch: string,
): Promise<Readonly<Record<string, string>>> {
  const objects = resolve(
    checkout.root,
    (await checkpointGit(checkout.root, ['rev-parse', '--git-path', 'objects'])).trim(),
  )
  const own = join(scratch, 'objects')
  await mkdir(own)
  return { GIT_OBJECT_DIRECTORY: own, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects }
}

/** A tree, and with files left out of it a digest of those too: no change goes unseen. */
function fingerprint(tree: string, left: LeftOut): string {
  if (left.size === 0) return tree
  const digest = createHash('sha256')
    .update(JSON.stringify([...left].sort()))
    .digest('hex')
  return `${tree}+${digest}`
}

const leftOut = (left: LeftOut, without: readonly string[] = []): LeftOut =>
  new Map([...left].filter(([path]) => !without.includes(path)))

/**
 * What the checkout's files are now, saving nothing (POD-13): equal values are equal files,
 * committed or not. `without` names files that do not count, such as a test report.
 */
export async function filesNow(
  checkout: Checkout,
  input: { without?: readonly string[]; signal?: AbortSignal } = {},
): Promise<string> {
  return await withScratch(async (scratch) => {
    const env = await ownObjects(checkout, scratch)
    const { tree, left } = await captureInto(checkout, scratch, { ...input, env })
    return fingerprint(tree, leftOut(left, input.without))
  })
}

export interface FileChange {
  readonly path: string
  /** It is not in git's index. */
  readonly untracked: boolean
  /** It was not there at the start. */
  readonly created: boolean
}

export interface FilesAtStart {
  /** The git tree at the start. */
  readonly tree: string
  /** What differs now, and what the files are now, as {@link filesNow} says it. */
  after(): Promise<{ changes: FileChange[]; now: string; folders: ReadonlySet<string> }>
  /** Removes what was kept for {@link after}. */
  done(): Promise<void>
}

/** The files now, kept until `done`, to say later which changed since. */
export async function filesAtStart(
  checkout: Checkout,
  input: { without?: readonly string[]; signal?: AbortSignal } = {},
): Promise<FilesAtStart> {
  const scratch = await mkdtemp(join(tmpdir(), 'podium-files-'))
  const done = async (): Promise<void> => await rm(scratch, { recursive: true, force: true })
  const { without } = input
  try {
    const env = await ownObjects(checkout, scratch)
    const start = await captureInto(checkout, scratch, { ...input, env })
    const left = leftOut(start.left, without)
    return {
      tree: start.tree,
      after: async () => {
        const end = await captureInto(checkout, scratch, { env, ...(without ? { without } : {}) })
        const endLeft = leftOut(end.left, without)
        const created = new Map<string, boolean>()
        if (end.tree !== start.tree)
          // One that was too large before was there.
          for (const change of await changesBetween(checkout.root, start.tree, end.tree, [], {
            env,
          }))
            created.set(change.path, change.status === 'A' && !left.has(change.path))
        for (const path of new Set([...left.keys(), ...endLeft.keys()]))
          if (left.get(path) !== endLeft.get(path) && !created.has(path))
            created.set(path, !left.has(path))
        const now = fingerprint(end.tree, endLeft)
        if (created.size === 0) return { changes: [], now, folders: new Set() }
        const git = async (argv: string[]) =>
          splitZ(await checkpointGit(checkout.root, argv, { env }))
        const tracked = new Set(await git(['ls-files', '-z']))
        const folders = new Set(await git(['ls-tree', '-r', '-d', '-z', '--name-only', start.tree]))
        return {
          changes: [...created].map(([path, isNew]) => ({
            path,
            untracked: !tracked.has(path),
            created: isNew,
          })),
          now,
          folders,
        }
      },
      done,
    }
  } catch (error) {
    await done()
    throw error
  }
}

// ── Taking one ───────────────────────────────────────────────────────────────

export interface TakeCheckpoint {
  readonly reason: CheckpointReason
  readonly sessionId?: string
  readonly limits?: CheckpointLimits
  /** When the turn began (ms): a file changed since makes the checkpoint approximate. */
  readonly turnBegan?: number
  readonly now?: number
  readonly signal?: AbortSignal
}

/**
 * Save the checkout's files. Answers the files read and the newest checkpoint, which holds
 * exactly them: a new one, or the one before when nothing changed since.
 */
export async function takeCheckpoint(
  checkout: Checkout,
  input: TakeCheckpoint,
): Promise<{ captured: CapturedFiles; checkpoint: StoredCheckpoint; created: boolean }> {
  return await withScratch(async (scratch) => {
    const captured = await captureInto(checkout, scratch, input)
    const key = await ensureKey(checkout)
    const held = await listCheckpoints(checkout)
    const newest = held[0]
    if (newest?.tree === captured.tree) return { captured, checkpoint: newest, created: false }
    const changes = await changesBetween(
      checkout.root,
      newest?.tree ?? (await lastCommitTree(checkout)),
      captured.tree,
    )
    const approximate =
      input.turnBegan !== undefined && (await changedSince(checkout.root, changes, input.turnBegan))
    // After the newest one even when the clock went back: the ids are the order.
    const time = Math.max(input.now ?? Date.now(), newest ? Number(newest.id.slice(0, 13)) + 1 : 0)
    const id = `${String(time).padStart(13, '0')}-${randomBytes(4).toString('hex')}`
    const meta: CheckpointRecord = {
      v: 1,
      at: new Date(time).toISOString(),
      reason: input.reason,
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      ...(newest ? { changed: changes.length } : {}),
      ...(approximate ? { approximate: true as const } : {}),
      root: checkout.root,
      skipped: [...captured.skipped],
      ...(captured.skippedMore ? { skippedMore: true as const } : {}),
    }
    const who = {
      GIT_AUTHOR_NAME: 'Podium',
      GIT_AUTHOR_EMAIL: 'podium@localhost',
      GIT_COMMITTER_NAME: 'Podium',
      GIT_COMMITTER_EMAIL: 'podium@localhost',
    }
    const commit = (
      await checkpointGit(checkout.root, ['commit-tree', captured.tree, '-F', '-'], {
        env: who,
        input: `Podium checkpoint\n\n${JSON.stringify(meta)}\n`,
      })
    ).trim()
    await checkpointGit(checkout.root, ['update-ref', refOf(key, id), commit])
    await deleteRefs(
      checkout.root,
      held.slice(CHECKPOINTS_KEPT - 1).map((old) => refOf(key, old.id)),
    )
    const { v: _v, skippedMore: _more, ...rest } = meta
    return {
      captured,
      checkpoint: { id, key, tree: captured.tree, ...rest, skippedMore: captured.skippedMore },
      created: true,
    }
  })
}

/** File systems keep times to the second at worst. */
const TIME_STEP_MS = 1000

/** Whether one of `changes` was made at or after `began`. A deletion shows on its folder. */
async function changedSince(
  root: string,
  changes: readonly RawChange[],
  began: number,
): Promise<boolean> {
  for (const { path } of changes) {
    for (let at = path; ; at = dirname(at)) {
      const info = await lstat(join(root, at)).catch(() => undefined)
      if (info && info.mtimeMs >= began - TIME_STEP_MS) return true
      if (info || at === '.') break
    }
  }
  return false
}

const UNFINISHED = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']

/** Whether a merge, rebase, cherry-pick or revert is unfinished in the checkout. */
export async function gitOperationOpen(checkout: Checkout): Promise<boolean> {
  const found = await Promise.all(
    UNFINISHED.map((name) =>
      lstat(join(checkout.gitDir, name)).then(
        () => true,
        () => false,
      ),
    ),
  )
  return found.includes(true)
}

// ── What a restore would change ──────────────────────────────────────────────

/** From the files as they are now to `target`: the files, and with `path` that file's patch. */
export async function diffToCheckpoint(
  checkout: Checkout,
  target: StoredCheckpoint,
  input: { path?: string; signal?: AbortSignal; maxPatchBytes: number },
): Promise<{ files: CheckpointFile[]; patch?: string }> {
  return await withScratch(async (scratch) => {
    const env = await ownObjects(checkout, scratch)
    const signal = input.signal ? { signal: input.signal } : {}
    const now = await captureInto(checkout, scratch, { env, ...signal })
    const paths = input.path === undefined ? [] : [input.path]
    const plan = await planChanges(checkout, now, target, paths, { env, ...signal })
    if (input.path === undefined) return { files: plan.changes }
    const patch = await checkpointGit(
      checkout.root,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        now.tree,
        target.tree,
        '--',
        input.path,
      ],
      { env, ...signal, maxBytes: input.maxPatchBytes },
    )
    return { files: plan.changes, patch }
  })
}

// ── Restoring ────────────────────────────────────────────────────────────────

export interface KeptFile {
  readonly path: string
  readonly reason: CheckpointKeptReason
}

type RestoreTarget = Pick<StoredCheckpoint, 'tree' | 'skipped' | 'skippedMore'>

/** The changes a restore makes, and the files it leaves alone because it holds no copy of them. */
async function planChanges(
  checkout: Checkout,
  now: CapturedFiles,
  target: RestoreTarget,
  paths: readonly string[],
  options: CheckpointGitOptions = {},
): Promise<{ changes: CheckpointFile[]; kept: KeptFile[] }> {
  const changes: CheckpointFile[] = []
  const kept: KeptFile[] = []
  const leftOut = new Set(target.skipped)
  const raw = await changesBetween(checkout.root, now.tree, target.tree, paths, options)
  const deleted = new Set(raw.filter((c) => c.status === 'D').map((c) => c.path))
  for (const { path, status, submodule } of raw) {
    if (submodule) kept.push({ path, reason: 'submodule' })
    // The checkpoint left this file out, so its absence there does not mean it was absent.
    else if (status === 'D' && (target.skippedMore || leftOut.has(path)))
      kept.push({ path, reason: 'not-saved' })
    // Something is there now that is not in the files just read: ignored, or too large.
    else if (status === 'A' && (await somethingInTheWay(checkout.root, path, deleted)))
      kept.push({ path, reason: 'not-saved' })
    else changes.push({ path, status })
  }
  return { changes, kept }
}

/**
 * Whether writing `path` would replace something the current files do not hold: a file or folder at
 * the path itself, or a file where one of its folders must be. A file in `deleted` is saved and
 * goes first; so does a folder all of whose files are.
 */
async function somethingInTheWay(
  root: string,
  path: string,
  deleted: ReadonlySet<string>,
): Promise<boolean> {
  const parts = path.split('/')
  for (let count = 1; count <= parts.length; count += 1) {
    const at = parts.slice(0, count).join('/')
    const info = await lstat(join(root, at)).catch(() => null)
    if (info === null) return false
    if (count < parts.length && info.isDirectory()) continue
    if (deleted.has(at)) return false
    if (count === parts.length && info.isDirectory()) return !(await onlyHolds(root, at, deleted))
    return true
  }
  return false
}

async function onlyHolds(
  root: string,
  folder: string,
  files: ReadonlySet<string>,
): Promise<boolean> {
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    const at = `${folder}/${entry.name}`
    if (entry.isDirectory() ? !(await onlyHolds(root, at, files)) : !files.has(at)) return false
  }
  return true
}

/**
 * Make the checkout's files those of `target`, all of them or `paths`. `now` is what
 * {@link takeCheckpoint} just read and saved. The index stays as it is.
 *
 * ORDER. The `.gitignore` files first: a file the target's rules ignore was not in the checkpoint
 * because it was ignored, and must not be deleted for that. Then the deletions, so that a folder
 * can take a file's place and the other way round, then the rest.
 */
export async function applyFiles(
  checkout: Checkout,
  now: CapturedFiles,
  target: RestoreTarget,
  paths: readonly string[] = [],
): Promise<{ changed: string[]; kept: KeptFile[] }> {
  const { root } = checkout
  const plan = await planChanges(checkout, now, target, paths)
  const kept = [...plan.kept]
  const changed: string[] = []
  await withScratch(async (scratch) => {
    const index = join(scratch, 'index')
    await checkpointGit(root, ['read-tree', target.tree], { index })
    const write = async (files: readonly string[]): Promise<void> => {
      if (files.length === 0) return
      await checkpointGit(root, ['checkout-index', '--force', '--quiet', '-z', '--stdin'], {
        index,
        input: `${files.join('\0')}\0`,
      })
      changed.push(...files)
    }
    const remove = async (files: readonly string[]): Promise<void> => {
      for (const file of files) {
        await unlink(join(root, file)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
        })
        changed.push(file)
        await removeEmptyFolders(root, file)
      }
    }
    const rules = (path: string) => path === '.gitignore' || path.endsWith('/.gitignore')
    const writes = plan.changes.filter((c) => c.status !== 'D').map((c) => c.path)
    const removals = plan.changes.filter((c) => c.status === 'D').map((c) => c.path)
    const clear = (path: string) => !removals.some((gone) => path.startsWith(`${gone}/`))
    const rulesFirst = writes.filter((path) => rules(path) && clear(path))
    await write(rulesFirst)
    await remove(removals.filter(rules))
    const others = removals.filter((path) => !rules(path))
    const ignored = new Set(await ignoredOf(root, others))
    for (const path of ignored) kept.push({ path, reason: 'not-saved' })
    await remove(others.filter((path) => !ignored.has(path)))
    const blocked = (path: string) => [...ignored].some((held) => path.startsWith(`${held}/`))
    const rest = writes.filter((path) => !rulesFirst.includes(path))
    for (const path of rest.filter(blocked)) kept.push({ path, reason: 'not-saved' })
    await write(rest.filter((path) => !blocked(path)))
  })
  return { changed: changed.sort(), kept }
}

/** Those of `paths` the ignore rules on disk name now; a file in the index is never one. */
async function ignoredOf(root: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) return []
  // `./` keeps a name that starts with `:` from being read as a pattern.
  const said = await checkpointGit(root, ['check-ignore', '-z', '--stdin'], {
    input: paths.map((path) => `./${path}\0`).join(''),
    okCodes: [1],
    literal: false,
  })
  return splitZ(said).map((path) => path.slice(2))
}

/** Git holds no empty folder: one that lost its last file goes too. */
async function removeEmptyFolders(root: string, file: string): Promise<void> {
  for (let at = dirname(file); at !== '.' && at !== '/'; at = dirname(at)) {
    try {
      await rmdir(join(root, at))
    } catch {
      return
    }
  }
}

/** The files of the last commit; an empty tree before the first one. */
export async function lastCommitTree(checkout: Checkout): Promise<string> {
  try {
    return (
      await checkpointGit(checkout.root, ['rev-parse', '--verify', '--quiet', 'HEAD^{tree}'])
    ).trim()
  } catch {
    return (
      await checkpointGit(checkout.root, ['hash-object', '-t', 'tree', '--stdin', '-w'])
    ).trim()
  }
}

/** Take `paths` back to the last commit in the real index: what was staged for them is dropped. */
export async function unstage(checkout: Checkout, paths: readonly string[]): Promise<void> {
  const head = await lastCommitTree(checkout)
  await checkpointGit(checkout.root, ['reset', '--quiet', head, '--', ...paths])
}
