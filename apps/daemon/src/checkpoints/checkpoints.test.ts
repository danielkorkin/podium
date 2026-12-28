/**
 * TAKING CHECKPOINTS (POD-17) on real git repositories in a temporary folder: one changes nothing a
 * person sees, the old ones go, and every turn of every agent takes one.
 */
import { lstatSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ObservedAgentState } from '@podium/harness'
import type { SessionId } from '@podium/model'
import {
  CHECKPOINTS_KEPT,
  CHECKPOINTS_LISTED_MAX,
  MACHINE_QUERY_KINDS as K,
} from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type CheckpointRepo, checkpointRepo, context, git } from './checkpoint-repo.test-support'
import { createCheckpointRecorder, inTurn } from './recorder'
import {
  answerCheckpointDiff,
  answerCheckpointList,
  withCheckpointCleanup,
} from './restore-command'
import {
  type Checkout,
  checkoutOf,
  dropCheckpointsOf,
  listCheckpoints,
  takeCheckpoint,
} from './store'

let r: CheckpointRepo
let dir: CheckpointRepo['dir']
let repo: CheckpointRepo['repo']
let tree: CheckpointRepo['tree']
let checkout: CheckpointRepo['checkout']
let put: CheckpointRepo['put']
let drop: CheckpointRepo['drop']
let take: CheckpointRepo['take']

beforeEach(async () => {
  r = await checkpointRepo()
  ;({ dir, repo, tree, checkout, put, drop, take } = r)
})
afterEach(() => r.remove())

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

  it('lists as many as the answer holds, and says when there are more', async () => {
    const { checkpoint } = await take()
    const refs = `refs/podium/checkpoints/${checkpoint.key}`
    const commit = git(tree, 'rev-parse', `${refs}/${checkpoint.id}`).trim()
    // An older one that could not be dropped.
    const older = (at: number) =>
      git(tree, 'update-ref', `${refs}/${String(at).padStart(13, '0')}-00000000`, commit)
    const ask = async () =>
      K.checkpointList.answer.parse(await answerCheckpointList(tree, { agents: () => [] }))
    for (let at = 1; at < CHECKPOINTS_LISTED_MAX; at += 1) older(at)
    const full = await ask()
    expect(full.checkpoints).toHaveLength(CHECKPOINTS_LISTED_MAX)
    expect(full).not.toHaveProperty('truncated')
    older(0)
    const cut = await ask()
    expect(cut).toMatchObject({ truncated: true })
    expect(cut.checkpoints).toHaveLength(CHECKPOINTS_LISTED_MAX)
    expect(cut.checkpoints[0]?.id).toBe(checkpoint.id)
  }, 60_000)

  it('goes with its worktree, once git no longer registers it; a new one starts empty', async () => {
    await take()
    const main = (await checkoutOf(repo)) as Checkout
    writeFileSync(join(repo, 'a.txt'), 'main\n')
    await takeCheckpoint(main, { reason: 'turn-end' })
    const refs = () =>
      git(repo, 'for-each-ref', '--format=x', 'refs/podium/checkpoints').length / 'x\n'.length
    // The folder is missing, as on an unmounted disk, and git still knows it: nothing goes.
    rmSync(tree, { recursive: true })
    expect(await dropCheckpointsOf(repo, tree)).toBe(0)
    git(repo, 'worktree', 'prune')
    // Another worktree's removal does not touch these.
    expect(await dropCheckpointsOf(repo, join(repo, '.worktrees', 'other'))).toBe(0)
    expect(refs()).toBe(2)
    git(repo, 'worktree', 'add', '-q', tree, 'x')
    expect(await listCheckpoints((await checkoutOf(tree)) as Checkout)).toEqual([])
    expect(await dropCheckpointsOf(repo, tree)).toBe(1)
    expect(await listCheckpoints(main)).toHaveLength(1)
  })

  it('is dropped after a removal the server ordered, not after one that kept the folder', async () => {
    await take()
    const body = { repoPath: repo, worktreePath: tree }
    const removal = (run: () => void) =>
      withCheckpointCleanup<typeof body>({
        schema: { safeParse: () => ({ success: false }) },
        onRestart: 'repeat',
        run: async () => {
          run()
          return { state: 'succeeded' }
        },
      }).run(body, context())
    await removal(() => {})
    expect(await listCheckpoints(checkout)).toHaveLength(1)
    await removal(() => git(repo, 'worktree', 'remove', '--force', tree))
    expect(git(repo, 'for-each-ref', 'refs/podium/checkpoints')).toBe('')
  })

  it('is approximate only when a file changed after the turn began', async () => {
    await take()
    put('a.txt', 'by the person\n')
    const old = Date.now() / 1000 - 60
    utimesSync(join(tree, 'a.txt'), old, old)
    const start = async () =>
      (
        await takeCheckpoint(checkout, {
          reason: 'turn-start',
          turnBegan: Date.now() - 30_000,
        })
      ).checkpoint.approximate
    expect(await start()).toBeUndefined()
    put('a.txt', 'by the agent\n')
    expect(await start()).toBe(true)
    await take()
    drop('b.txt')
    expect(await start()).toBe(true)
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
        { path: 'new.txt', status: 'D' },
        { path: 'a.txt', status: 'M' },
        { path: 'b.txt', status: 'A' },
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
  const state = (phase: ObservedAgentState['phase']) =>
    ({ phase, since: new Date().toISOString() }) as ObservedAgentState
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
