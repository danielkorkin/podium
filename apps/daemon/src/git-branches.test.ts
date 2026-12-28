import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GIT_BRANCHES_MAX, MACHINE_QUERY_KINDS as K } from '@podium/protocol'
import { afterEach, describe, expect, it } from 'vitest'
import { readGitBranches } from './git-branches'

const signal = new AbortController().signal
const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

let day = 1
function git(root: string, args: string[], input?: string): string {
  const date = `2026-01-${String(day).padStart(2, '0')}T00:00:00Z`
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    ...(input === undefined ? {} : { input }),
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test | Person',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  }).trim()
}
function commit(root: string, subject: string) {
  day += 1
  git(root, ['commit', '--allow-empty', '-qm', subject])
}
async function repo() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-')))
  roots.push(root)
  git(root, ['init', '-q', '-b', 'main'])
  commit(root, 'first')
  return root
}

describe('git.branches', () => {
  it('lists local and remote branches, newest first, with their upstream and worktree', async () => {
    const cwd = await repo()
    git(cwd, ['remote', 'add', 'origin', 'https://github.com/octocat/hello.git'])
    const base = git(cwd, ['rev-parse', 'HEAD'])
    commit(cwd, 'on the remote\twith a tab')
    git(cwd, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
    git(cwd, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'])
    git(cwd, ['reset', '-q', '--hard', base])
    commit(cwd, 'only here')
    git(cwd, ['branch', '-q', '--set-upstream-to=origin/main'])
    git(cwd, ['branch', '--no-track', 'gone', base])
    git(cwd, ['config', 'branch.gone.remote', 'origin'])
    git(cwd, ['config', 'branch.gone.merge', 'refs/heads/gone'])
    const other = join(cwd, 'other tree')
    git(cwd, ['worktree', 'add', '-q', '-b', 'feat/other', other, base])

    const answer = await readGitBranches(cwd, signal)
    expect(K.gitBranches.answer.parse(answer)).toEqual(answer)
    expect(answer.more).toBe(false)
    expect(answer.branches.slice(0, 2).map((b) => b.name)).toEqual(['main', 'origin/main'])
    const named = Object.fromEntries(answer.branches.map((b) => [b.name, b]))
    // `origin/HEAD` is a pointer, not a branch.
    expect(Object.keys(named).sort()).toEqual(['feat/other', 'gone', 'main', 'origin/main'])
    expect(named.main).toMatchObject({
      remote: false,
      current: true,
      sha: git(cwd, ['rev-parse', 'HEAD']),
      subject: 'only here',
      author: 'Test | Person',
      upstream: 'origin/main',
      upstreamGone: false,
      ahead: 1,
      behind: 1,
      worktreePath: cwd,
    })
    expect(Number.isNaN(Date.parse(named.main!.committedAt))).toBe(false)
    expect(named['origin/main']).toMatchObject({
      remote: true,
      current: false,
      subject: 'on the remote\twith a tab',
      upstream: null,
      ahead: null,
      behind: null,
      worktreePath: null,
    })
    expect(named.gone).toMatchObject({ upstreamGone: true, ahead: null, behind: null })
    expect(named['feat/other']).toMatchObject({ current: false, worktreePath: other })
    // `current` follows the folder that is asked about.
    const there = await readGitBranches(other, signal)
    expect(there.branches.filter((b) => b.current).map((b) => b.name)).toEqual(['feat/other'])
  })

  it('reads a branch level with its upstream as zero, and a repository without commits as none', async () => {
    const cwd = await repo()
    git(cwd, ['branch', '-q', '--track', 'level', 'main'])
    const { branches } = await readGitBranches(cwd, signal)
    expect(branches.find((b) => b.name === 'level')).toMatchObject({
      upstream: 'main',
      ahead: 0,
      behind: 0,
    })
    const empty = await mkdtemp(join(tmpdir(), 'git-branches-'))
    roots.push(empty)
    git(empty, ['init', '-q'])
    expect(await readGitBranches(empty, signal)).toEqual({ branches: [], more: false })
  })

  it('stops at the limit and says there are more', async () => {
    const cwd = await repo()
    const refs = Array.from(
      { length: GIT_BRANCHES_MAX },
      (_, i) => `create refs/heads/b${i} HEAD\n`,
    )
    git(cwd, ['update-ref', '--stdin'], refs.join(''))
    const answer = await readGitBranches(cwd, signal)
    expect([answer.branches.length, answer.more]).toEqual([GIT_BRANCHES_MAX, true])
  })

  it('fails with git words outside a repository, and stops on a cancel', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'git-branches-'))
    roots.push(cwd)
    await expect(readGitBranches(cwd, signal)).rejects.toMatchObject({
      reason: 'failed',
      message: expect.stringContaining('not a git repository'),
    })
    await expect(readGitBranches(cwd, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
})
