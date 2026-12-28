/**
 * CHECKPOINTS (POD-17) on real git repositories in a temporary folder: taking one changes nothing a
 * person sees, a restore can be undone, and a file Podium has no copy of is never lost.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ObservedAgentState } from '@podium/harness'
import type { SessionId } from '@podium/model'
import {
  CHECKPOINTS_KEPT,
  type CheckpointRestoreCommandBody,
  type CheckpointRestoreCommandResult,
  MACHINE_QUERY_KINDS as K,
} from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CommandRunContext, CommandRunOutcome } from '../machine-commands/kinds'
import { createCheckpointRecorder, inTurn } from './recorder'
import {
  answerCheckpointDiff,
  answerCheckpointList,
  type CheckpointDeps,
  checkpointRestoreCommand,
  type FolderAgent,
} from './restore-command'
import {
  type Checkout,
  type CheckpointLimits,
  checkoutOf,
  listCheckpoints,
  sweepCheckpoints,
  takeCheckpoint,
} from './store'

let dir: string
let repo: string
let tree: string
let checkout: Checkout
let agents: FolderAgent[]

const git = (cwd: string, ...argv: string[]): string =>
  execFileSync('git', argv, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  })
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(tree, path)), { recursive: true })
  writeFileSync(join(tree, path), text)
}
const read = (path: string) => readFileSync(join(tree, path), 'utf8')
const has = (path: string) => existsSync(join(tree, path))
const drop = (path: string) => rmSync(join(tree, path), { recursive: true })

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'podium-checkpoints-')))
  repo = join(dir, 'repo')
  git(dir, 'init', '-q', '-b', 'main', repo)
  writeFileSync(join(repo, 'a.txt'), 'one\n')
  writeFileSync(join(repo, 'b.txt'), 'bee\n')
  writeFileSync(join(repo, '.gitignore'), 'ignored/\n*.log\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'init')
  tree = join(repo, '.worktrees', 'x')
  git(repo, 'worktree', 'add', '-q', '-b', 'x', tree)
  checkout = (await checkoutOf(tree)) as Checkout
  agents = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const take = async (limits?: CheckpointLimits, sessionId = 's1') =>
  await takeCheckpoint(checkout, {
    reason: 'turn-end',
    sessionId,
    ...(limits ? { limits } : {}),
  })

const context = (): CommandRunContext =>
  ({ signal: new AbortController().signal, progress: () => {} }) as unknown as CommandRunContext
const deps = (limits?: CheckpointLimits): CheckpointDeps => ({
  agents: () => agents,
  ...(limits ? { limits } : {}),
})
const restore = async (
  body: Partial<CheckpointRestoreCommandBody>,
  limits?: CheckpointLimits,
): Promise<{ state: string; reason?: string; result: CheckpointRestoreCommandResult }> => {
  const outcome: CommandRunOutcome = await checkpointRestoreCommand(deps(limits)).run(
    { cwd: tree, repoRoot: repo, ...body } as CheckpointRestoreCommandBody,
    context(),
  )
  return {
    state: outcome.state,
    ...('reason' in outcome && outcome.reason ? { reason: outcome.reason } : {}),
    result: ('result' in outcome ? outcome.result : {}) as CheckpointRestoreCommandResult,
  }
}

describe('taking a checkpoint', () => {
  it('leaves the index, HEAD, the branches and the status exactly as they were', async () => {
    put('a.txt', 'staged\n')
    git(tree, 'add', 'a.txt')
    put('a.txt', 'staged, then edited\n')
    put('new.txt', 'new\n')
    const index = join(checkout.gitDir, 'index')
    const facts = () => ({
      index: readFileSync(index).toString('hex'),
      time: lstatSync(index).mtimeMs,
      head: git(tree, 'rev-parse', 'HEAD', 'main', 'x'),
      status: git(tree, '--no-optional-locks', 'status', '--porcelain'),
    })
    const before = facts()
    const { checkpoint } = await take()
    expect(facts()).toEqual(before)
    expect(git(tree, 'show', `${checkpoint.tree}:a.txt`)).toBe('staged, then edited\n')
    expect(git(tree, 'show', `${checkpoint.tree}:new.txt`)).toBe('new\n')
  })

  it('makes none when nothing changed, and counts what did', async () => {
    expect((await take()).created).toBe(true)
    expect((await take()).created).toBe(false)
    put('a.txt', 'two\n')
    put('c.txt', 'sea\n')
    expect((await take()).checkpoint.changed).toBe(2)
    expect(await listCheckpoints(checkout)).toHaveLength(2)
  })

  it('sees an edit of the same size in the same moment as the last index write', async () => {
    await take()
    // The size and the times are what git compares; only the content tells these two apart.
    const time = Math.floor(lstatSync(join(checkout.gitDir, 'index')).mtimeMs / 1000)
    put('a.txt', 'two\n')
    utimesSync(join(tree, 'a.txt'), time, time)
    git(tree, 'add', 'a.txt')
    utimesSync(join(checkout.gitDir, 'index'), time, time)
    put('a.txt', 'six\n')
    utimesSync(join(tree, 'a.txt'), time, time)
    const { checkpoint } = await take()
    expect(git(tree, 'show', `${checkpoint.tree}:a.txt`)).toBe('six\n')
  })

  it('leaves out ignored files, files too large, and a repository inside', async () => {
    put('ignored/x', 'x')
    put('debug.log', 'x')
    put('big.bin', 'x'.repeat(200))
    put('small.txt', 'x')
    git(dir, 'init', '-q', join(tree, 'inner'))
    put('inner/file', 'x')
    const { checkpoint } = await take({ fileBytes: 100, totalBytes: 1000, files: 10 })
    expect(git(tree, 'ls-tree', '-r', '--name-only', checkpoint.tree).trim().split('\n')).toEqual([
      '.gitignore',
      'a.txt',
      'b.txt',
      'small.txt',
    ])
    expect([...checkpoint.skipped].sort()).toEqual(['big.bin', 'inner/'])
  })

  it('works before the first commit', async () => {
    const fresh = join(dir, 'fresh')
    git(dir, 'init', '-q', fresh)
    writeFileSync(join(fresh, 'f'), 'f\n')
    const at = (await checkoutOf(fresh)) as Checkout
    const { checkpoint } = await takeCheckpoint(at, { reason: 'turn-start' })
    expect(git(fresh, 'show', `${checkpoint.tree}:f`)).toBe('f\n')
  })

  it('keeps the newest ones only, and the kept ones survive git gc', async () => {
    for (let at = 0; at < CHECKPOINTS_KEPT + 3; at += 1) {
      put('a.txt', `${at}\n`)
      await take()
    }
    git(repo, 'gc', '-q', '--prune=now')
    const held = await listCheckpoints(checkout)
    expect(held).toHaveLength(CHECKPOINTS_KEPT)
    expect(git(repo, 'show', `${held.at(-1)?.tree}:a.txt`)).toBe('3\n')
  }, 60_000)

  it('goes with its worktree; a new one at the same path starts empty', async () => {
    await take()
    const main = (await checkoutOf(repo)) as Checkout
    writeFileSync(join(repo, 'a.txt'), 'main\n')
    await takeCheckpoint(main, { reason: 'turn-end' })
    expect(await sweepCheckpoints(checkout.commonDir)).toBe(0)
    git(repo, 'worktree', 'remove', '--force', tree)
    git(repo, 'worktree', 'add', '-q', tree, 'x')
    expect(await listCheckpoints((await checkoutOf(tree)) as Checkout)).toEqual([])
    expect(await sweepCheckpoints(checkout.commonDir)).toBe(1)
    expect(await listCheckpoints(main)).toHaveLength(1)
  })
})

describe('restoring', () => {
  it('puts every file back, leaves the index alone, and can be undone', async () => {
    put('dir/keep.txt', 'keep\n')
    const { checkpoint } = await take()
    put('a.txt', 'changed\n')
    drop('b.txt')
    drop('dir')
    put('later/deep/new.txt', 'new\n')
    const index = readFileSync(join(checkout.gitDir, 'index')).toString('hex')

    const done = await restore({ checkpoint: checkpoint.id })
    expect(done).toMatchObject({
      state: 'succeeded',
      result: {
        root: tree,
        files: ['a.txt', 'b.txt', 'dir/keep.txt', 'later/deep/new.txt'],
        total: 4,
        keptTotal: 0,
        at: checkpoint.at,
      },
    })
    expect([read('a.txt'), read('b.txt'), read('dir/keep.txt')]).toEqual([
      'one\n',
      'bee\n',
      'keep\n',
    ])
    expect(has('later')).toBe(false)
    expect(readFileSync(join(checkout.gitDir, 'index')).toString('hex')).toBe(index)

    expect((await restore({ checkpoint: done.result.undo as string })).state).toBe('succeeded')
    expect(read('a.txt')).toBe('changed\n')
    expect(read('later/deep/new.txt')).toBe('new\n')
    expect([has('b.txt'), has('dir')]).toEqual([false, false])
  })

  it('puts back only the files named', async () => {
    const { checkpoint } = await take()
    put('a.txt', 'changed\n')
    put('b.txt', 'changed\n')
    const done = await restore({ checkpoint: checkpoint.id, paths: ['a.txt'] })
    expect(done.result.files).toEqual(['a.txt'])
    expect([read('a.txt'), read('b.txt')]).toEqual(['one\n', 'changed\n'])
  })

  it('takes a name with special characters as it is, and never as a pattern', async () => {
    put('[a].txt', 'x\n')
    put('sp ace\u00e9.txt', 'x\n')
    const { checkpoint } = await take()
    put('[a].txt', 'y\n')
    put('sp ace\u00e9.txt', 'y\n')
    put('a.txt', 'y\n')
    await restore({ checkpoint: checkpoint.id, paths: ['[a].txt', 'sp ace\u00e9.txt', '*'] })
    expect([read('[a].txt'), read('sp ace\u00e9.txt'), read('a.txt')]).toEqual([
      'x\n',
      'x\n',
      'y\n',
    ])
  })

  it('swaps a file and a folder, and restores a link and a mode', async () => {
    put('thing', 'file\n')
    symlinkSync('a.txt', join(tree, 'link'))
    writeFileSync(join(tree, 'run.sh'), 'x\n', { mode: 0o755 })
    const { checkpoint } = await take()
    drop('thing')
    put('thing/inside.txt', 'folder\n')
    drop('link')
    put('link', 'plain\n')
    drop('run.sh')
    const done = await restore({ checkpoint: checkpoint.id })
    expect(done.result.keptTotal).toBe(0)
    expect(read('thing')).toBe('file\n')
    expect(lstatSync(join(tree, 'link')).isSymbolicLink()).toBe(true)
    expect(lstatSync(join(tree, 'run.sh')).mode & 0o111).not.toBe(0)
    await restore({ checkpoint: done.result.undo as string })
    expect(read('thing/inside.txt')).toBe('folder\n')
  })

  it('never overwrites a file that is ignored now', async () => {
    put('secret.txt', 'old\n')
    const { checkpoint } = await take()
    put('.gitignore', 'ignored/\n*.log\nsecret.txt\n')
    put('secret.txt', 'precious\n')
    const done = await restore({ checkpoint: checkpoint.id })
    expect(read('secret.txt')).toBe('precious\n')
    expect(done.result.kept).toEqual([{ path: 'secret.txt', reason: 'not-saved' }])
  })

  it('never deletes a file that was ignored then', async () => {
    put('ignored/data', 'precious\n')
    const { checkpoint } = await take()
    put('.gitignore', '')
    put('new.txt', 'new\n')
    const done = await restore({ checkpoint: checkpoint.id })
    expect(read('ignored/data')).toBe('precious\n')
    expect(has('new.txt')).toBe(false)
    expect(done.result.kept).toEqual([{ path: 'ignored/data', reason: 'not-saved' }])
  })

  it('never touches a file that was, or is, too large to save', async () => {
    const limits = { fileBytes: 100, totalBytes: 1000, files: 10 }
    put('was-big', 'x'.repeat(200))
    put('is-big', 'x')
    const { checkpoint } = await take(limits)
    put('was-big', 'small now')
    put('is-big', 'y'.repeat(200))
    const done = await restore({ checkpoint: checkpoint.id }, limits)
    expect(read('was-big')).toBe('small now')
    expect(read('is-big')).toBe('y'.repeat(200))
    expect(done.result.keptTotal).toBe(2)
  })

  it('leaves a folder that holds something it did not save', async () => {
    put('thing', 'file\n')
    const { checkpoint } = await take()
    drop('thing')
    put('thing/inside.txt', 'x\n')
    put('thing/debug.log', 'precious\n')
    const done = await restore({ checkpoint: checkpoint.id })
    expect(read('thing/debug.log')).toBe('precious\n')
    expect(done.result.kept).toContainEqual({ path: 'thing', reason: 'not-saved' })
  })

  it('refuses while an agent is mid-turn; single files go ahead once the person agreed', async () => {
    const { checkpoint } = await take()
    put('a.txt', 'changed\n')
    agents = [{ sessionId: 's1', cwd: join(tree, '.'), working: true }]
    const one = { checkpoint: checkpoint.id, paths: ['a.txt'] }
    expect(await restore({ checkpoint: checkpoint.id })).toMatchObject({ reason: 'working' })
    expect(await restore({ checkpoint: checkpoint.id, whileWorking: true })).toMatchObject({
      reason: 'working',
    })
    expect(await restore(one)).toMatchObject({ reason: 'working' })
    expect(read('a.txt')).toBe('changed\n')
    expect((await restore({ ...one, whileWorking: true })).state).toBe('succeeded')
    expect(read('a.txt')).toBe('one\n')
  })

  it('refuses all files in a shared checkout, and allows one', async () => {
    const { checkpoint } = await take()
    put('a.txt', 'changed\n')
    agents = [
      { sessionId: 's1', cwd: tree, working: false },
      { sessionId: 's2', cwd: join(tree, '.'), working: false },
    ]
    expect(await restore({ checkpoint: checkpoint.id })).toMatchObject({ reason: 'shared' })
    expect(await answerCheckpointList(tree, deps())).toMatchObject({ shared: 'other-sessions' })
    expect((await restore({ checkpoint: checkpoint.id, paths: ['a.txt'] })).state).toBe('succeeded')

    // The main checkout is always shared; an agent in a worktree inside it is not in it.
    agents = [{ sessionId: 's1', cwd: tree, working: true }]
    expect(await answerCheckpointList(repo, deps())).toEqual({
      checkpoints: [],
      shared: 'main-checkout',
      working: false,
    })
  })

  it('says when the checkpoint is gone, and refuses a folder outside the repository', async () => {
    expect(await restore({ checkpoint: '0000000000001-00000000' })).toMatchObject({
      reason: 'gone',
    })
    expect(await restore({ cwd: dir, checkpoint: '0000000000001-00000000' })).toMatchObject({
      reason: 'refused',
    })
  })
})

describe('discarding a file', () => {
  it('goes back to the last commit, staged or not, and can be undone', async () => {
    put('a.txt', 'staged\n')
    git(tree, 'add', 'a.txt')
    put('a.txt', 'edited\n')
    put('b.txt', 'other work\n')
    const done = await restore({ paths: ['a.txt'] })
    expect(done.result.files).toEqual(['a.txt'])
    expect(git(tree, 'status', '--porcelain')).toBe(' M b.txt\n')
    await restore({ checkpoint: done.result.undo as string, paths: ['a.txt'] })
    expect(read('a.txt')).toBe('edited\n')
  })

  it('removes a new file, a staged one and a new folder; brings a deleted one back', async () => {
    put('new.txt', 'x')
    put('added.txt', 'x')
    git(tree, 'add', 'added.txt')
    put('folder/one', 'x')
    drop('a.txt')
    await restore({ paths: ['new.txt', 'added.txt', 'folder/', 'a.txt'] })
    expect(git(tree, 'status', '--porcelain')).toBe('')
    expect(has('folder')).toBe(false)
  })

  it('undoes a rename when both names are given', async () => {
    git(tree, 'mv', 'a.txt', 'z.txt')
    await restore({ paths: ['z.txt', 'a.txt'] })
    expect(git(tree, 'status', '--porcelain')).toBe('')
  })

  it('changes nothing while git is locked, and leaves the lock file', async () => {
    put('a.txt', 'edited\n')
    const lock = join(checkout.gitDir, 'index.lock')
    writeFileSync(lock, '')
    expect(await restore({ paths: ['a.txt'] })).toMatchObject({ reason: 'git-locked' })
    expect(read('a.txt')).toBe('edited\n')
    expect(existsSync(lock)).toBe(true)
  })

  it('keeps an untracked file too large to save', async () => {
    put('big', 'x'.repeat(200))
    const done = await restore({ paths: ['big'] }, { fileBytes: 100, totalBytes: 1000, files: 10 })
    expect(has('big')).toBe(true)
    expect(done.result.total).toBe(0)
  })
})

describe('the diff', () => {
  it('says what a restore would change, and writes nothing into the repository', async () => {
    const { checkpoint } = await take()
    put('a.txt', 'changed\n')
    drop('b.txt')
    put('new.txt', 'new\n')
    const objects = () => git(tree, 'count-objects')
    const before = objects()
    const ask = (path?: string) =>
      answerCheckpointDiff(
        tree,
        { checkpoint: checkpoint.id, path },
        K.checkpointDiff.maxAnswerBytes,
        new AbortController().signal,
      )
    expect(await ask()).toEqual({
      files: [
        { path: 'a.txt', status: 'M' },
        { path: 'b.txt', status: 'A' },
        { path: 'new.txt', status: 'D' },
      ],
      total: 3,
    })
    expect((await ask('a.txt')).patch).toContain('-changed\n+one\n')
    expect(objects()).toBe(before)
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith('podium-checkpoint-'))).toEqual(
      [],
    )
  })
})

describe('the recorder', () => {
  const state = (phase: ObservedAgentState['phase']) => ({ phase }) as ObservedAgentState
  const session = 's1' as SessionId

  it('takes one at the start and the end of a turn, whatever the agent', async () => {
    const recorder = createCheckpointRecorder({ cwdOf: () => tree })
    recorder.observed(session, state('working'), false)
    await recorder.settled()
    put('a.txt', 'by the agent\n')
    recorder.observed(session, state('needs_user'), false)
    recorder.observed(session, state('working'), false)
    await recorder.settled()
    expect(await listCheckpoints(checkout)).toHaveLength(1)
    recorder.observed(session, state('idle'), false)
    await recorder.settled()
    const held = await listCheckpoints(checkout)
    expect(held.map(({ reason, sessionId }) => [reason, sessionId])).toEqual([
      ['turn-end', 's1'],
      ['turn-start', 's1'],
    ])
  })

  it('takes none for history, for an unknown state, or outside a repository', async () => {
    const taken: string[] = []
    const recorder = createCheckpointRecorder({
      cwdOf: (id) => (id === session ? tree : dir),
      take: async (_, input) => taken.push(input.reason),
    })
    recorder.observed(session, state('unknown'), false)
    recorder.observed(session, state('working'), true)
    recorder.observed('s2' as SessionId, state('working'), false)
    await recorder.settled()
    expect(taken).toEqual([])
    recorder.observed(session, state('idle'), false)
    await recorder.settled()
    expect(taken).toEqual(['turn-end'])
  })

  it('many turns at once in one checkout: one runs, one waits for all the rest', async () => {
    const taken: string[] = []
    const recorder = createCheckpointRecorder({
      cwdOf: () => tree,
      take: async (_, input) => {
        taken.push(input.sessionId)
        await new Promise((done) => setTimeout(done, 200))
      },
    })
    for (let at = 0; at < 10; at += 1)
      recorder.observed(`s${at}` as SessionId, state('working'), false)
    await recorder.settled()
    expect(taken).toHaveLength(2)
  })

  it('knows when an agent is mid-turn', () => {
    expect(['working', 'needs_user', 'compacting'].map((p) => inTurn(state(p as never)))).toEqual([
      true,
      true,
      true,
    ])
    expect(['idle', 'errored', 'ended', 'unknown'].map((p) => inTurn(state(p as never)))).toEqual([
      false,
      false,
      false,
      false,
    ])
  })
})
