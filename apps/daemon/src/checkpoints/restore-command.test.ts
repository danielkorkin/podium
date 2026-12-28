/**
 * RESTORING AND DISCARDING FILES (POD-17) on real git repositories: every restore can be undone, a
 * file Podium has no copy of is never lost, and the machine refuses at the wrong moment.
 */
import { existsSync, lstatSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type CheckpointRepo, checkpointRepo, context, git } from './checkpoint-repo.test-support'
import { answerCheckpointList, checkpointRestoreCommand } from './restore-command'
import { listCheckpoints } from './store'

let r: CheckpointRepo
let dir: CheckpointRepo['dir']
let repo: CheckpointRepo['repo']
let tree: CheckpointRepo['tree']
let checkout: CheckpointRepo['checkout']
let deps: CheckpointRepo['deps']
let put: CheckpointRepo['put']
let read: CheckpointRepo['read']
let has: CheckpointRepo['has']
let drop: CheckpointRepo['drop']
let take: CheckpointRepo['take']
let restore: CheckpointRepo['restore']

beforeEach(async () => {
  r = await checkpointRepo()
  ;({ dir, repo, tree, checkout, deps, put, read, has, drop, take, restore } = r)
})
afterEach(() => r.remove())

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
    r.agentsAre({ sessionId: 's1', cwd: join(tree, '.'), working: true })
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
    r.agentsAre(
      { sessionId: 's1', cwd: tree, working: false },
      { sessionId: 's2', cwd: join(tree, '.'), working: false },
    )
    expect(await restore({ checkpoint: checkpoint.id })).toMatchObject({ reason: 'shared' })
    expect(await answerCheckpointList(tree, deps())).toMatchObject({ shared: 'other-sessions' })
    expect((await restore({ checkpoint: checkpoint.id, paths: ['a.txt'] })).state).toBe('succeeded')

    // The main checkout is always shared; an agent in a worktree inside it is not in it.
    r.agentsAre({ sessionId: 's1', cwd: tree, working: true })
    expect(await answerCheckpointList(repo, deps())).toEqual({
      checkpoints: [],
      shared: 'main-checkout',
      working: false,
      merging: false,
    })
  })

  it('looks again after the files are saved: an agent that began meanwhile stops it', async () => {
    const { checkpoint } = await take()
    put('a.txt', 'changed\n')
    let asked = 0
    const outcome = await checkpointRestoreCommand({
      agents: () => [{ sessionId: 's1', cwd: tree, working: ++asked > 1 }],
    }).run({ cwd: tree, repoRoot: repo, checkpoint: checkpoint.id }, context())
    expect(outcome).toMatchObject({ state: 'failed', reason: 'working' })
    expect(read('a.txt')).toBe('changed\n')
  })

  it('changes nothing when the files cannot be saved first', async () => {
    const { checkpoint } = await take()
    git(tree, 'config', 'filter.broken.clean', 'false')
    git(tree, 'config', 'filter.broken.required', 'true')
    put('.gitattributes', '*.txt filter=broken\n')
    put('a.txt', 'changed\n')
    expect(await restore({ checkpoint: checkpoint.id })).toMatchObject({ reason: 'not-saved' })
    expect(await restore({ paths: ['a.txt'] })).toMatchObject({ reason: 'not-saved' })
    expect(read('a.txt')).toBe('changed\n')
    expect(await listCheckpoints(checkout)).toHaveLength(1)
  })

  it.each(['merge', 'rebase'])('leaves an unfinished %s as it is', async (operation) => {
    const { checkpoint } = await take()
    put('a.txt', 'theirs\n')
    git(tree, 'commit', '-qam', 'x')
    writeFileSync(join(repo, 'a.txt'), 'ours\n')
    git(repo, 'commit', '-qam', 'main')
    expect(() => git(tree, operation, 'main')).toThrow()
    const facts = () => [git(tree, 'ls-files', '--unmerged'), read('a.txt')]
    const before = facts()
    expect(before[0]).not.toBe('')
    await take()
    expect(await answerCheckpointList(tree, deps())).toMatchObject({ merging: true })
    expect(await restore({ checkpoint: checkpoint.id })).toMatchObject({ reason: 'merging' })
    expect(await restore({ paths: ['a.txt'] })).toMatchObject({ reason: 'merging' })
    expect(facts()).toEqual(before)
    // One file from a checkpoint changes that file only; the conflict stays recorded.
    await restore({ checkpoint: checkpoint.id, paths: ['a.txt'] })
    expect(facts()).toEqual([before[0], 'one\n'])
    git(tree, operation, '--abort')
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
