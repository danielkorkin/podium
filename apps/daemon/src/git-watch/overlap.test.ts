import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { WORKTREE_CHANGES_MAX } from '@podium/model'
import { MACHINE_QUERY_KINDS as K } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { compareCommits, readWorktreeChanges } from './overlap'

let root: string
let repo: string
const signal = new AbortController().signal

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim()

function write(cwd: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), text)
  }
}

function commit(cwd: string, files: Record<string, string>): string {
  write(cwd, files)
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-qm', 'change')
  return git(cwd, 'rev-parse', 'HEAD')
}

function worktree(name: string, from = 'main'): string {
  const path = join(root, name)
  git(repo, 'worktree', 'add', '-q', '-b', name, path, from)
  return path
}

const changes = (cwd: string, dirty = true, parentBranch = 'main', landingBranch = 'main') =>
  readWorktreeChanges({ cwd, parentBranch, landingBranch }, dirty)

const lines = (marked: Record<number, string> = {}) =>
  Array.from({ length: 30 }, (_, at) => marked[at] ?? `line ${at}`).join('\n')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'podium-overlap-test-'))
  repo = join(root, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  commit(repo, { 'shared.ts': lines(), 'other.ts': 'one', 'old name.ts': lines() })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('readWorktreeChanges', () => {
  it('lists committed, edited and new files, and not what the parent branch did since', async () => {
    const a = worktree('a')
    const head = commit(a, { 'shared.ts': lines({ 1: 'a' }) })
    write(a, { 'other.ts': 'two', 'new dir/é\n.ts': 'new' })
    commit(repo, { 'on-main.ts': 'later' })
    expect(await changes(a)).toEqual({
      head,
      committed: ['shared.ts'],
      uncommitted: ['new dir/é\n.ts', 'other.ts'],
    })
  })

  it('says when a worktree changes more files than a report holds', async () => {
    const a = worktree('a')
    const many = Object.fromEntries(
      Array.from({ length: WORKTREE_CHANGES_MAX + 1 }, (_, at) => [`many/${at}.ts`, '']),
    )
    write(a, many)
    const cut = await changes(a)
    expect(cut?.uncommitted).toHaveLength(WORKTREE_CHANGES_MAX)
    expect(cut?.cut).toBe(true)
    // Within the limit once the generated files are left out: nothing written is missing.
    rmSync(join(a, 'many/0.ts'))
    write(a, { 'bun.lock': '' })
    expect(await changes(a)).not.toHaveProperty('cut')
  })

  it('names a moved file by both its names', async () => {
    const a = worktree('a')
    git(a, 'mv', 'old name.ts', 'moved.ts')
    expect((await changes(a))?.uncommitted).toEqual(['moved.ts', 'old name.ts'])
    git(a, 'commit', '-qm', 'move')
    expect((await changes(a))?.committed).toEqual(['moved.ts', 'old name.ts'])
  })

  it('leaves out the parent task’s files on a stacked branch, also after a rebase', async () => {
    const parent = worktree('parent')
    commit(parent, { 'parent.ts': '1' })
    const child = worktree('child', 'parent')
    commit(child, { 'child.ts': '1' })
    expect((await changes(child, true, 'parent'))?.committed).toEqual(['child.ts'])
    commit(repo, { 'on-main.ts': 'later' })
    git(child, 'rebase', '-q', 'main')
    git(child, 'rebase', '-q', '--onto', 'main', 'HEAD~1')
    expect((await changes(child, true, 'parent'))?.committed).toEqual(['child.ts'])
  })

  it('says nothing rather than "no files" when git cannot answer', async () => {
    expect(await changes(root)).toBeUndefined()
    expect(await changes(worktree('a'), true, 'gone', 'gone too')).toBeUndefined()
  })
})

describe('compareCommits', () => {
  const compare = async (ours: string, theirs: string, paths: string[], cwd = repo) =>
    K.gitOverlap.answer.parse(
      await compareCommits(
        K.gitOverlap.request.parse({ cwd, pairs: [{ ours, theirs, paths }] }),
        signal,
      ),
    )

  it('tells a real conflict from two edits of one file that merge', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((name) => worktree(name)) as [string, string, string]
    const ours = commit(a, { 'shared.ts': lines({ 2: 'a' }) })
    const clash = commit(b, { 'shared.ts': lines({ 2: 'b' }) })
    const apart = commit(c, { 'shared.ts': lines({ 25: 'c' }) })
    const both = { ours: ['shared.ts'], theirs: ['shared.ts'] }
    expect((await compare(ours, clash, ['shared.ts'])).pairs).toEqual([
      { ...both, conflicts: ['shared.ts'] },
    ])
    expect((await compare(ours, apart, ['shared.ts'])).pairs).toEqual([{ ...both, conflicts: [] }])
  })

  it('writes nothing to the repository', async () => {
    const ours = commit(worktree('a'), { 'shared.ts': lines({ 2: 'a' }) })
    const theirs = commit(worktree('b'), { 'shared.ts': lines({ 2: 'b' }) })
    const stored = () => readdirSync(join(repo, '.git/objects'), { recursive: true }).sort()
    const before = stored()
    await compare(ours, theirs, ['shared.ts'], join(root, 'a'))
    expect(stored()).toEqual(before)
  })

  it('gives a task built on the other one no changes of the other side', async () => {
    const ours = commit(worktree('a'), { 'shared.ts': lines({ 2: 'a' }) })
    const theirs = commit(worktree('b', 'a'), { 'shared.ts': lines({ 2: 'b' }) })
    expect((await compare(ours, theirs, ['shared.ts'])).pairs).toEqual([
      { ours: [], theirs: ['shared.ts'], conflicts: [] },
    ])
  })

  it('answers null for a commit it does not have, and still answers the others', async () => {
    const ours = commit(worktree('a'), { 'shared.ts': lines({ 2: 'a' }) })
    const theirs = commit(worktree('b'), { 'shared.ts': lines({ 2: 'b' }) })
    const paths = ['shared.ts']
    const answer = await compareCommits(
      {
        cwd: repo,
        pairs: [
          { ours, theirs: 'f'.repeat(40), paths },
          { ours, theirs, paths },
        ],
      },
      signal,
    )
    expect(answer.pairs.map((pair) => pair?.conflicts ?? null)).toEqual([null, ['shared.ts']])
  })

  it('reads the repository’s own word on generated files', async () => {
    const ours = commit(repo, {
      '.gitattributes': 'api/*.json linguist-generated\nhand.json -linguist-generated\n',
    })
    expect((await compare(ours, ours, ['api/x.json', 'hand.json', 'shared.ts'])).generated).toEqual(
      ['api/x.json'],
    )
  })
})
