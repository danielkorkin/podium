/**
 * `issue.rebase`, `issue.pr` and `issue.merge` ON THIS MACHINE (POD-8067), on real git
 * repositories in a temporary folder. The GitHub CLI is played by the test.
 *
 * Every outcome and every restart check: a merge fast-forwards the repository's folder to the
 * branch tip once; a root on another branch, a branch that cannot fast-forward, a conflict and a
 * dirty worktree each end with their reason and change nothing they should not; a branch already
 * in its parent succeeds `alreadyLanded`; a step that runs out of time ends `timeout`; a lock file
 * left behind is named and never deleted; two merges of one repository and a worktree being made
 * there take turns on the repository's lock.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MACHINE_QUERY_KINDS } from '@podium/protocol'
import type {
  IssueGitCommandResult,
  IssueMergeCommandBody,
  IssuePrCommandBody,
  IssueRebaseCommandBody,
} from '@podium/protocol/daemon'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conflictEnding, issueRefsOf, readConflictNow } from '../git/conflict-facts'
import { repoLockKey, repoLockWaiting, withRepoLockKey } from '../git/repo-lock'
import { type GitResult, type GitRunner, runGit } from '../git/run-git'
import { type IssueGitCommandDeps, issueGitKinds } from './issue-git'
import type { CommandRunContext, CommandRunOutcome } from './kinds'
import { machineCommandKinds } from './kinds'

const BRANCH = 'issue/1-x'

let dir: string
let repo: string
let worktree: string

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
  }).trim()

const commit = (cwd: string, file: string, text: string, message = file) => {
  writeFileSync(join(cwd, file), text)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'podium-issue-git-'))
  repo = join(dir, 'repo')
  git(dir, 'init', '-q', '-b', 'main', repo)
  // The command's own git (a rebase writes commits) reads the identity from the repository.
  git(repo, 'config', 'user.name', 't')
  git(repo, 'config', 'user.email', 't@example.com')
  commit(repo, 'a.txt', 'one\n', 'init')
  worktree = join(repo, '.worktrees', 'issue-1-x')
  git(repo, 'worktree', 'add', '-q', '-b', BRANCH, '--', worktree, 'main')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const steps: string[] = []
function context(extra: Partial<CommandRunContext> = {}): CommandRunContext {
  steps.length = 0
  return {
    commandId: 'effect:eff_1',
    partition: 'repo:m:/repo',
    signal: new AbortController().signal,
    repeated: false,
    progress: (stage) => {
      steps.push(stage)
    },
    readFile: async () => {
      throw new Error('no files')
    },
    readFileTo: async () => {
      throw new Error('no files')
    },
    writeFile: async () => {
      throw new Error('no files')
    },
    writtenFile: async () => undefined,
    ...extra,
  } as CommandRunContext
}

const kinds = (deps: IssueGitCommandDeps = {}) =>
  issueGitKinds({ retry: { retries: 1, delayMs: 0 }, ...deps })

const mergeBody = (over: Partial<IssueMergeCommandBody> = {}): IssueMergeCommandBody => ({
  issueId: 'iss_1',
  repoPath: repo,
  worktreePath: worktree,
  branch: BRANCH,
  parentBranch: 'main',
  autoRebase: false,
  ...over,
})
const rebaseBody = (): IssueRebaseCommandBody => ({
  issueId: 'iss_1',
  worktreePath: worktree,
  parentBranch: 'main',
})
const prBody = (): IssuePrCommandBody => ({
  issueId: 'iss_1',
  worktreePath: worktree,
  branch: BRANCH,
  parentBranch: 'main',
})

const resultOf = (outcome: CommandRunOutcome): IssueGitCommandResult =>
  ('result' in outcome ? outcome.result : {}) as IssueGitCommandResult

const check = async <B>(kind: { onRestart: unknown }, body: B) => {
  const rule = kind.onRestart as {
    check: (b: B, c: CommandRunContext) => Promise<CommandRunOutcome>
  }
  return await rule.check(body, context({ repeated: true }))
}

describe('registered', () => {
  it('the three kinds, with their restart rules', () => {
    expect(machineCommandKinds.get('issue.rebase')?.onRestart).toHaveProperty('check')
    expect(machineCommandKinds.get('issue.merge')?.onRestart).toHaveProperty('check')
    expect(machineCommandKinds.get('issue.pr')?.onRestart).toBe('repeat')
  })
})

describe('issue.merge', () => {
  it('1: fast-forwards the parent to the branch tip, once, with its steps; again is alreadyLanded', async () => {
    const tip = commit(worktree, 'b.txt', 'two\n')
    const { merge } = kinds()
    const first = await merge.run(mergeBody(), context())
    expect(first).toMatchObject({
      state: 'succeeded',
      result: { landedSha: tip, rebased: false, rebaseSkipped: 'off' },
    })
    expect(steps).toEqual(['checking', 'merging'])
    expect(git(repo, 'rev-parse', 'main')).toBe(tip)
    // 5: delivered twice: the second finds it landed and merges nothing.
    const second = await merge.run(mergeBody(), context())
    expect(second).toMatchObject({
      state: 'succeeded',
      result: { landedSha: tip, alreadyLanded: true },
    })
    expect(git(repo, 'rev-parse', 'main')).toBe(tip)
  })

  it('rebases first when asked, then fast-forwards', async () => {
    commit(worktree, 'b.txt', 'two\n')
    commit(repo, 'c.txt', 'three\n')
    const { merge } = kinds()
    const outcome = await merge.run(mergeBody({ autoRebase: true }), context())
    expect(outcome).toMatchObject({ state: 'succeeded', result: { rebased: true } })
    expect(steps).toEqual(['rebasing', 'checking', 'merging'])
    expect(git(repo, 'rev-parse', 'main')).toBe(git(worktree, 'rev-parse', 'HEAD'))
  })

  it('expectedHead: a branch at another commit is head-moved, before the rebase; nothing changed', async () => {
    const seen = commit(worktree, 'b.txt', 'two\n')
    const tip = commit(worktree, 'd.txt', 'four\n')
    const main = commit(repo, 'c.txt', 'three\n')
    const { merge } = kinds()
    const outcome = await merge.run(mergeBody({ autoRebase: true, expectedHead: seen }), context())
    expect(outcome).toMatchObject({
      state: 'failed',
      reason: 'head-moved',
      result: { rebased: false, head: tip },
    })
    expect([git(repo, 'rev-parse', 'main'), git(worktree, 'rev-parse', 'HEAD')]).toEqual([
      main,
      tip,
    ])
    // At that commit, named by its first characters, it is rebased and lands.
    const landed = await merge.run(
      mergeBody({ autoRebase: true, expectedHead: tip.slice(0, 7) }),
      context(),
    )
    expect(landed).toMatchObject({ state: 'succeeded', result: { rebased: true } })
    expect(git(repo, 'rev-parse', 'main')).toBe(git(worktree, 'rev-parse', 'HEAD'))
  })

  it('expectedHead: a commit added while the merge rebased is not merged unseen', async () => {
    const seen = commit(worktree, 'b.txt', 'two\n')
    const main = commit(repo, 'c.txt', 'three\n')
    const { merge } = kinds({
      git: async (argv, cwd) => {
        // The first step after the rebase: an agent commits meanwhile.
        if (argv[0] === 'symbolic-ref') commit(worktree, 'late.txt', 'late\n')
        return await runGit(argv, cwd)
      },
    })
    expect(
      await merge.run(mergeBody({ autoRebase: true, expectedHead: seen }), context()),
    ).toMatchObject({ state: 'failed', reason: 'head-moved', result: { rebased: true } })
    expect(git(repo, 'rev-parse', 'main')).toBe(main)
  })

  it('takes the condition of an expectedHead it is going to check, and no other', async () => {
    const { merge } = kinds()
    const expectedHead = 'abcdef0'
    const asks = async (condition: unknown, over = {}) =>
      await merge.runIf?.(condition, mergeBody(over))
    expect(await asks({ expectedHead }, { expectedHead })).toBe(true)
    expect(await asks({ expectedHead })).toBe(false)
    expect(await asks({ expectedHead, more: 1 }, { expectedHead })).toBe(false)
  })

  it('9: works with a freed worktree, and skips the rebase', async () => {
    const tip = commit(worktree, 'b.txt', 'two\n')
    git(repo, 'worktree', 'remove', '--', worktree)
    const { merge } = kinds()
    expect(await merge.run(mergeBody({ autoRebase: true }), context())).toMatchObject({
      state: 'succeeded',
      result: { landedSha: tip, rebaseSkipped: 'worktree-missing' },
    })
    expect(
      await merge.run(mergeBody({ autoRebase: true, worktreePath: undefined }), context()),
    ).toMatchObject({ state: 'succeeded', result: { alreadyLanded: true } })
  })

  it('6: a root on another branch is root-not-on-parent; nothing merged, the root unchanged', async () => {
    commit(worktree, 'b.txt', 'two\n')
    git(repo, 'switch', '-q', '-c', 'dev')
    const before = git(repo, 'rev-parse', 'main')
    const { merge } = kinds()
    const outcome = await merge.run(mergeBody(), context())
    expect(outcome).toMatchObject({
      state: 'failed',
      reason: 'root-not-on-parent',
      result: { currentBranch: 'dev' },
    })
    expect(resultOf(outcome).output).toContain("is on 'dev', not the parent branch 'main'")
    expect(git(repo, 'rev-parse', 'main')).toBe(before)
    expect(git(repo, 'symbolic-ref', '--short', 'HEAD')).toBe('dev')
    git(repo, 'switch', '-q', '--detach')
    expect(await merge.run(mergeBody(), context())).toMatchObject({
      reason: 'root-not-on-parent',
      result: { currentBranch: '(detached HEAD)' },
    })
  })

  it('a parent that moved on is not-fast-forward; nothing merged', async () => {
    commit(worktree, 'b.txt', 'two\n')
    const moved = commit(repo, 'c.txt', 'three\n')
    const { merge } = kinds()
    expect(await merge.run(mergeBody(), context())).toMatchObject({
      state: 'failed',
      reason: 'not-fast-forward',
    })
    expect(git(repo, 'rev-parse', 'main')).toBe(moved)
  })

  it('7: a rebase conflict stops the merge before it merges, and is left in progress', async () => {
    commit(worktree, 'a.txt', 'branch\n')
    const moved = commit(repo, 'a.txt', 'parent\n')
    const { merge } = kinds()
    const outcome = await merge.run(mergeBody({ autoRebase: true }), context())
    expect(outcome).toMatchObject({
      state: 'failed',
      reason: 'conflict',
      result: { rebased: false },
    })
    expect(git(repo, 'rev-parse', 'main')).toBe(moved)
    expect(existsSync(git(worktree, 'rev-parse', '--git-path', 'rebase-merge'))).toBe(true)
  })

  it('5: after a restart: landed is succeeded; not landed is not-done; a rebase in progress is conflict', async () => {
    const tip = commit(worktree, 'b.txt', 'two\n')
    const { merge } = kinds()
    expect(await check(merge, mergeBody())).toMatchObject({ state: 'failed', reason: 'not-done' })
    git(repo, 'merge', '-q', '--ff-only', tip)
    expect(await check(merge, mergeBody())).toMatchObject({
      state: 'succeeded',
      result: { landedSha: tip },
    })
  })

  it('5: a lock file left behind is named after a restart, and never deleted', async () => {
    commit(worktree, 'b.txt', 'two\n')
    const lock = join(repo, '.git', 'index.lock')
    writeFileSync(lock, '')
    const { merge } = kinds()
    const checked = await check(merge, mergeBody())
    expect(checked).toMatchObject({
      state: 'failed',
      reason: 'not-done',
      result: { lockFile: lock },
    })
    expect(existsSync(lock)).toBe(true)
    // A run meets it too: git-locked, the file named, the file kept.
    const ran = await merge.run(mergeBody(), context())
    expect(ran).toMatchObject({ state: 'failed', reason: 'git-locked' })
    expect(resultOf(ran).lockFile).toContain('index.lock')
    expect(existsSync(lock)).toBe(true)
  })

  it('a step that ran out of time ends timeout', async () => {
    commit(worktree, 'b.txt', 'two\n')
    const slow: GitRunner = async (argv, cwd) =>
      argv[0] === 'merge'
        ? ({ ok: false, stdout: '', stderr: '', output: 'killed', timedOut: true } as GitResult)
        : await runGit(argv, cwd)
    const { merge } = kinds({ git: slow })
    expect(await merge.run(mergeBody(), context())).toMatchObject({
      state: 'failed',
      reason: 'timeout',
    })
  })

  it('4: two merges and a worktree being made in one repository take turns on its lock', async () => {
    const tip = commit(worktree, 'b.txt', 'two\n')
    const order: string[] = []
    const { merge } = kinds()
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    // A worktree being made in the same repository holds the lock first.
    const key = await repoLockKey(repo)
    if (!key) throw new Error('test repository has no lock key')
    const making = withRepoLockKey(key, async () => {
      order.push('worktree')
      await held
      git(
        repo,
        'worktree',
        'add',
        '-q',
        '-b',
        'issue/2-y',
        '--',
        join(repo, '.worktrees', 'y'),
        'main',
      )
    })
    // Each joins the queue before the next asks: a caller looks the lock's key up with git
    // first, so callers that ask at once reach the lock in any order.
    const queued = (count: number) =>
      vi.waitFor(() => expect(repoLockWaiting(key)).toBe(count), { timeout: 5_000 })
    await vi.waitFor(() => expect(order).toEqual(['worktree']), { timeout: 5_000 })
    const first = merge.run(mergeBody(), context()).then((o) => {
      order.push('merge-1')
      return o
    })
    await queued(1)
    const second = merge.run(mergeBody(), context()).then((o) => {
      order.push('merge-2')
      return o
    })
    await queued(2)
    expect(order).toEqual(['worktree'])
    release()
    await making
    const [a, b] = await Promise.all([first, second])
    expect(order).toEqual(['worktree', 'merge-1', 'merge-2'])
    expect(a).toMatchObject({ state: 'succeeded', result: { landedSha: tip } })
    expect(b).toMatchObject({ state: 'succeeded', result: { alreadyLanded: true } })
    expect(existsSync(join(repo, '.worktrees', 'y'))).toBe(true)
  })
})

describe('issue.rebase', () => {
  it('rebases onto the parent and reports the new head', async () => {
    commit(worktree, 'b.txt', 'two\n')
    commit(repo, 'c.txt', 'three\n')
    const { rebase } = kinds()
    const outcome = await rebase.run(rebaseBody(), context())
    expect(outcome).toMatchObject({ state: 'succeeded' })
    expect(resultOf(outcome).head).toBe(git(worktree, 'rev-parse', 'HEAD'))
    expect(steps).toEqual(['rebasing'])
  })

  it('7: a conflict is left in progress and reported conflict; a restart check says so too', async () => {
    commit(worktree, 'a.txt', 'branch\n')
    commit(repo, 'a.txt', 'parent\n')
    const { rebase } = kinds()
    const outcome = await rebase.run(rebaseBody(), context())
    expect(outcome).toMatchObject({ state: 'failed', reason: 'conflict' })
    expect(resultOf(outcome).output).toMatch(/conflict/i)
    expect(existsSync(git(worktree, 'rev-parse', '--git-path', 'rebase-merge'))).toBe(true)
    expect(await check(rebase, rebaseBody())).toMatchObject({ state: 'failed', reason: 'conflict' })
    // A second ask meets the rebase in progress and does not start another.
    expect(await rebase.run(rebaseBody(), context())).toMatchObject({ reason: 'conflict' })
  })

  it('POD-14: a conflict names its files and the commits of both sides that touched them', async () => {
    const older = commit(worktree, 'a.txt', 'branch\n', 'Our change')
    commit(worktree, 'mine.txt', 'x\n', 'Not about the conflict')
    // Three landings on the parent: one commit names its issue, one does not but its branch is
    // still there, one touches another file.
    const named = commit(repo, 'a.txt', 'p1\n', 'First (POD-9)\n\nSee POD-77.')
    const unnamed = commit(repo, 'a.txt', 'p2\n', 'Second')
    const landed = commit(repo, 'c.txt', 'three\n', 'Third')
    git(repo, 'branch', 'issue/8-second', landed)
    git(repo, 'branch', 'elsewhere', landed)
    const { rebase, merge } = kinds()
    const conflict = {
      files: ['a.txt'],
      fileCount: 1,
      ours: [{ sha: older, subject: 'Our change' }],
      oursCount: 1,
      theirs: [
        { sha: unnamed, subject: 'Second', tips: [{ branch: 'issue/8-second', sha: landed }] },
        { sha: named, subject: 'First (POD-9)', refs: ['POD-9'] },
      ],
      theirsCount: 2,
      stoppedAt: older,
      onto: landed,
    }
    const outcome = await rebase.run(rebaseBody(), context())
    expect(resultOf(outcome).conflict).toEqual(conflict)
    // The same facts while it stays in progress: asked again, after a restart, from a merge.
    expect(resultOf(await rebase.run(rebaseBody(), context())).conflict).toEqual(conflict)
    expect(resultOf(await check(rebase, rebaseBody())).conflict).toEqual(conflict)
    const merged = await merge.run(mergeBody({ autoRebase: true }), context())
    expect(merged).toMatchObject({ state: 'failed', reason: 'conflict' })
    expect(resultOf(merged)).toMatchObject({ conflict, rebased: false })
  })

  it('POD-14: asked now, a stopped rebase says what is still in conflict; an aborted one says none', async () => {
    const from = commit(worktree, 'a.txt', 'branch\n', 'Ours')
    const onto = commit(repo, 'a.txt', 'parent\n', 'Theirs')
    const now = async () => await readConflictNow(runGit, worktree)
    expect(await now()).toEqual({ rebase: null })
    await kinds().rebase.run(rebaseBody(), context())
    const stopped = await now()
    expect(stopped).toMatchObject({
      rebase: { branch: BRANCH, from, onto, startedAt: expect.any(Number) },
      facts: { files: ['a.txt'], fileCount: 1 },
    })
    // The same rebase answers the same start: that is what makes two presses one hand-over.
    expect((await now()).rebase).toEqual(stopped.rebase)
    writeFileSync(join(worktree, 'a.txt'), 'both\n')
    git(worktree, 'add', 'a.txt')
    expect((await now()).facts?.files ?? []).toEqual([])
    git(worktree, 'rebase', '--abort')
    expect(await now()).toEqual({ rebase: null })
  })

  it('says from git alone how a stopped rebase ended, also when the parent moved on', async () => {
    commit(worktree, 'a.txt', 'branch\n', 'Ours')
    const onto = commit(repo, 'a.txt', 'parent\n', 'Theirs')
    const ending = async (of: { onto?: string } = { onto }) =>
      await conflictEnding(runGit, worktree, { branch: BRANCH, parent: 'main', ...of })
    await kinds().rebase.run(rebaseBody(), context())
    expect(await ending()).toBe('stopped')
    git(worktree, 'rebase', '--abort')
    expect(await ending()).toBe('aborted')
    // An older record does not name the commit: "not on the parent" may only mean it moved.
    expect(await ending({})).toBeUndefined()
    await kinds().rebase.run(rebaseBody(), context())
    writeFileSync(join(worktree, 'a.txt'), 'both\n')
    git(worktree, 'add', 'a.txt')
    // Resolved but not continued is not finished.
    expect(await ending()).toBe('stopped')
    git(worktree, '-c', 'core.editor=true', 'rebase', '--continue')
    expect(await ending()).toBe('finished')
    expect(await ending({})).toBe('finished')
    commit(repo, 'c.txt', 'later\n', 'Later')
    expect(await ending()).toBe('finished')
    expect(await ending({ onto: 'f'.repeat(40) })).toBeUndefined()
  })

  it('a commit that names many issues, or has many branches, is cut and says so', async () => {
    commit(worktree, 'a.txt', 'branch\n', 'Ours')
    const tags = [1, 2, 3, 4, 5, 6].map((n) => `[POD-${n}]`).join(' ')
    // Longer than a reference can be: not one, and it must not cost the answer.
    commit(repo, 'a.txt', 'p1\n', `Many\n\n${tags} [POD-${'9'.repeat(80)}]`)
    const unnamed = commit(repo, 'a.txt', 'p2\n', 'Unnamed')
    for (let n = 11; n <= 16; n += 1) git(repo, 'branch', `issue/${n}-x`, unnamed)
    await kinds().rebase.run(rebaseBody(), context())
    const { facts } = MACHINE_QUERY_KINDS.gitConflict.answer.parse(
      await readConflictNow(runGit, worktree),
    )
    const [tipped, named] = facts?.theirs ?? []
    expect(tipped).toMatchObject({ sha: unnamed, moreTips: true })
    expect(tipped?.tips).toHaveLength(5)
    expect(named).toMatchObject({
      refs: ['POD-1', 'POD-2', 'POD-3', 'POD-4', 'POD-5'],
      moreRefs: true,
    })
  })

  it('POD-14: git that cannot say leaves the conflict without facts, never another end', async () => {
    commit(worktree, 'a.txt', 'branch\n')
    commit(repo, 'a.txt', 'parent\n')
    const { rebase } = kinds({
      git: async (argv, cwd) => {
        if (argv[0] === 'diff') throw new Error('gone')
        return await runGit(argv, cwd)
      },
    })
    const outcome = await rebase.run(rebaseBody(), context())
    expect(outcome).toMatchObject({ state: 'failed', reason: 'conflict' })
    expect(resultOf(outcome)).not.toHaveProperty('conflict')
  })

  it('POD-14: a commit belongs to the issues it names, not to every one it mentions', () => {
    expect(issueRefsOf('Fix it (POD-9)\n\nLike POD-1 (POD-2).\n\nPodium-Issue: POD-3')).toEqual([
      'POD-3',
      'POD-9',
    ])
    expect(issueRefsOf('[POD-4] Fix')).toEqual(['POD-4'])
    expect(issueRefsOf('Merge pull request (#12)\n\nPodium-Issue: #7')).toEqual(['#7'])
    expect(issueRefsOf('Undo what POD-5 did')).toEqual([])
  })

  it('7: a dirty worktree is dirty, naming its changes; nothing rebased', async () => {
    const head = commit(worktree, 'b.txt', 'two\n')
    commit(repo, 'c.txt', 'three\n')
    writeFileSync(join(worktree, 'b.txt'), 'changed\n')
    const { rebase } = kinds()
    const outcome = await rebase.run(rebaseBody(), context())
    expect(outcome).toMatchObject({ state: 'failed', reason: 'dirty' })
    expect(resultOf(outcome).output).toContain('b.txt')
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('9: a worktree that is not there is worktree-missing', async () => {
    git(repo, 'worktree', 'remove', '--', worktree)
    const { rebase } = kinds()
    expect(await rebase.run(rebaseBody(), context())).toMatchObject({
      state: 'failed',
      reason: 'worktree-missing',
    })
  })
})

describe('issue.pr', () => {
  const ready = async () => ({ state: 'ready' as const })
  const ok = (stdout: string): GitResult => ({ ok: true, stdout, stderr: '', output: stdout })
  const no = (output: string): GitResult => ({ ok: false, stdout: '', stderr: output, output })

  /** A remote that has the branch (or not), so `ls-remote` answers from a real repository. */
  const withRemote = (pushed: boolean) => {
    const remote = join(dir, 'remote.git')
    git(dir, 'init', '-q', '--bare', remote)
    git(repo, 'remote', 'add', 'origin', remote)
    if (pushed) git(worktree, 'push', '-q', 'origin', BRANCH)
  }

  it('8: an open pull request of the branch is found and its URL returned; nothing created', async () => {
    const asked: string[][] = []
    const gh: GitRunner = async (argv) => {
      asked.push([...argv])
      return ok(JSON.stringify({ url: 'https://github.com/example/p/pull/3', state: 'OPEN' }))
    }
    const { pr } = kinds({ gh, githubStatus: ready })
    expect(await pr.run(prBody(), context())).toEqual({
      state: 'succeeded',
      result: { prUrl: 'https://github.com/example/p/pull/3', prExisted: true },
    })
    expect(asked.map((a) => a.slice(0, 2))).toEqual([['pr', 'view']])
  })

  it('8: creates one for a pushed branch and returns its URL', async () => {
    withRemote(true)
    const gh: GitRunner = async (argv) =>
      argv[1] === 'view'
        ? no('no pull requests found for branch')
        : ok('https://github.com/example/p/pull/4\n')
    const { pr } = kinds({ gh, githubStatus: ready })
    expect(await pr.run(prBody(), context())).toMatchObject({
      state: 'succeeded',
      result: { prUrl: 'https://github.com/example/p/pull/4' },
    })
    expect(steps).toEqual(['checking', 'creating'])
  })

  it('8: not signed in and not pushed each end with their sentence; nothing created', async () => {
    const created: string[][] = []
    const gh: GitRunner = async (argv) => {
      if (argv[1] === 'create') created.push([...argv])
      return no('no pull requests found for branch')
    }
    const signedOut = kinds({ gh, githubStatus: async () => ({ state: 'logged-out' as const }) })
    expect(await signedOut.pr.run(prBody(), context())).toMatchObject({
      state: 'failed',
      reason: 'not-signed-in',
      result: { output: 'The GitHub CLI (gh) is not signed in on this machine.' },
    })
    withRemote(false)
    const { pr } = kinds({ gh, githubStatus: ready })
    expect(await pr.run(prBody(), context())).toMatchObject({
      state: 'failed',
      reason: 'not-pushed',
      result: { output: `The remote has no branch ${BRANCH}.` },
    })
    expect(created).toEqual([])
  })

  describe('with push', () => {
    const pushBody = (): IssuePrCommandBody => ({ ...prBody(), push: true })
    const remote = () => join(dir, 'remote.git')
    const tipAt = (cwd: string, ref = BRANCH) => git(cwd, 'rev-parse', `refs/heads/${ref}`)
    const remoteHas = (ref: string) => git(remote(), 'for-each-ref', `refs/heads/${ref}`) !== ''

    /** A bare remote whose default branch is `main`, holding it. */
    const pushRemote = () => {
      git(dir, 'init', '-q', '--bare', '-b', 'main', remote())
      git(repo, 'remote', 'add', 'origin', remote())
      git(repo, 'push', '-q', 'origin', 'main')
    }
    /** `gh` with no pull request until one is created. */
    const freshGh = () => {
      const asked: string[][] = []
      let made = false
      const url = 'https://github.com/example/p/pull/9'
      const gh: GitRunner = async (argv) => {
        asked.push([...argv])
        if (argv[1] === 'create') {
          made = true
          return ok(`${url}\n`)
        }
        return made ? ok(JSON.stringify({ url, state: 'OPEN' })) : no('no pull requests found')
      }
      return { gh, asked, creates: () => asked.filter((a) => a[1] === 'create').length }
    }

    it('pushes this branch alone, then creates; a run after a restart does neither again', async () => {
      pushRemote()
      commit(worktree, 'b.txt', 'two\n')
      git(worktree, 'tag', '-a', '-m', 'v1', 'v1')
      git(repo, 'branch', 'other')
      git(repo, 'config', 'push.followTags', 'true')
      const pushes: string[][] = []
      const spy: GitRunner = async (argv, cwd) => {
        if (argv[0] === 'push') pushes.push([...argv])
        return await runGit(argv, cwd)
      }
      const g = freshGh()
      const { pr } = kinds({ gh: g.gh, git: spy, githubStatus: ready })
      expect(await pr.run(pushBody(), context())).toMatchObject({
        state: 'succeeded',
        result: { prUrl: 'https://github.com/example/p/pull/9' },
      })
      expect(steps).toEqual(['checking', 'pushing', 'creating'])
      expect(tipAt(remote())).toBe(tipAt(worktree))
      expect(git(remote(), 'for-each-ref', '--format=%(refname)').split('\n')).toEqual([
        `refs/heads/${BRANCH}`,
        'refs/heads/main',
      ])
      expect(git(worktree, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(`origin/${BRANCH}`)
      expect(await pr.run(pushBody(), context({ repeated: true }))).toMatchObject({
        state: 'succeeded',
        result: { prExisted: true },
      })
      expect(g.creates()).toBe(1)
      expect(pushes).toHaveLength(1)
      expect(pushes[0]?.some((arg) => arg.startsWith('--force') || arg === '-f')).toBe(false)
    })

    it('a remote branch behind this one is brought up, and the open pull request found', async () => {
      pushRemote()
      git(worktree, 'push', '-q', 'origin', BRANCH)
      commit(worktree, 'b.txt', 'two\n')
      const gh: GitRunner = async () => {
        // The look comes after the push.
        expect(tipAt(remote())).toBe(tipAt(worktree))
        return ok(JSON.stringify({ url: 'https://github.com/example/p/pull/3', state: 'OPEN' }))
      }
      const { pr } = kinds({ gh, githubStatus: ready })
      expect(await pr.run(pushBody(), context())).toMatchObject({
        state: 'succeeded',
        result: { prExisted: true },
      })
    })

    it('a remote branch that moved on is push-rejected and stays as it was', async () => {
      pushRemote()
      git(worktree, 'push', '-q', 'origin', BRANCH)
      const other = join(dir, 'other')
      git(dir, 'clone', '-q', '-b', BRANCH, remote(), other)
      const theirs = commit(other, 'c.txt', 'theirs\n')
      git(other, 'push', '-q', 'origin', BRANCH)
      commit(worktree, 'b.txt', 'ours\n')
      const g = freshGh()
      const { pr } = kinds({ gh: g.gh, githubStatus: ready })
      const ended = await pr.run(pushBody(), context())
      expect(ended).toMatchObject({ state: 'failed', reason: 'push-rejected' })
      expect(resultOf(ended).output).toContain('[rejected]')
      expect(tipAt(remote())).toBe(theirs)
      expect(g.asked).toEqual([])
    })

    it('a push the remote refuses is push-failed with its words', async () => {
      pushRemote()
      const hook = join(remote(), 'hooks', 'pre-receive')
      writeFileSync(hook, '#!/bin/sh\necho "no pushes today" >&2\nexit 1\n', { mode: 0o755 })
      const { pr } = kinds({ gh: freshGh().gh, githubStatus: ready })
      const ended = await pr.run(pushBody(), context())
      expect(ended).toMatchObject({ state: 'failed', reason: 'push-failed' })
      expect(resultOf(ended).output).toContain('no pushes today')
    })

    it('the parent branch and the default branch of the remote are never pushed', async () => {
      pushRemote()
      git(repo, 'branch', 'release')
      const before = tipAt(remote(), 'main')
      commit(repo, 'd.txt', 'local\n')
      const g = freshGh()
      const { pr } = kinds({ gh: g.gh, githubStatus: ready })
      for (const over of [
        { branch: 'main', parentBranch: 'release' },
        { branch: 'release', parentBranch: 'release' },
        { branch: 'release', parentBranch: 'origin/release' },
      ]) {
        expect(await pr.run({ ...pushBody(), ...over }, context())).toMatchObject({
          state: 'failed',
          reason: 'push-failed',
        })
      }
      expect(tipAt(remote(), 'main')).toBe(before)
      expect(remoteHas('release')).toBe(false)
      expect(g.asked).toEqual([])
    })

    it('an empty remote names no default branch, so nothing is pushed', async () => {
      withRemote(false)
      const { pr } = kinds({ gh: freshGh().gh, githubStatus: ready })
      expect(await pr.run(pushBody(), context())).toMatchObject({
        state: 'failed',
        reason: 'push-failed',
      })
      expect(remoteHas(BRANCH)).toBe(false)
    })

    it('a branch that tracks a local branch goes to origin; signed out pushes nothing', async () => {
      pushRemote()
      git(worktree, 'branch', '--set-upstream-to=main')
      const signedOut = kinds({
        gh: freshGh().gh,
        githubStatus: async () => ({ state: 'logged-out' as const }),
      })
      expect(await signedOut.pr.run(pushBody(), context())).toMatchObject({
        reason: 'not-signed-in',
      })
      expect(remoteHas(BRANCH)).toBe(false)
      const { pr } = kinds({ gh: freshGh().gh, githubStatus: ready })
      expect((await pr.run(pushBody(), context())).state).toBe('succeeded')
      expect(remoteHas(BRANCH)).toBe(true)
    })
  })

  it('a branch named by digits alone is looked for by branch, not as a pull request number', async () => {
    withRemote(false)
    git(repo, 'branch', '42')
    git(repo, 'push', '-q', 'origin', '42')
    const asked: string[][] = []
    const gh: GitRunner = async (argv) => {
      asked.push([...argv])
      return argv[1] === 'list' ? ok('[]') : ok('https://github.com/example/p/pull/5\n')
    }
    const { pr } = kinds({ gh, githubStatus: ready })
    expect(await pr.run({ ...prBody(), branch: '42' }, context())).toMatchObject({
      state: 'succeeded',
      result: { prUrl: 'https://github.com/example/p/pull/5' },
    })
    expect(asked.map((a) => a[1])).toEqual(['list', 'create'])
  })

  it('a branch name that reads as an option is refused before gh runs', async () => {
    let ran = false
    const gh: GitRunner = async () => {
      ran = true
      return ok('')
    }
    const { pr } = kinds({ gh, githubStatus: ready })
    expect(await pr.run({ ...prBody(), branch: '--force' }, context())).toMatchObject({
      state: 'failed',
      reason: 'git-failed',
    })
    expect(ran).toBe(false)
  })
})
