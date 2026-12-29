import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { repoOpCommand } from '../repo-op'
import { localRepoOp } from '../repo-op-exec'

/** Everything a task changed (POD-223), read from real temporary repositories. */

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).trim()
const put = (cwd: string, path: string, content: string | Buffer): void =>
  writeFileSync(join(cwd, path), content)
const commit = (cwd: string, message: string): string => {
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-qm', message)
  return git(cwd, 'rev-parse', 'HEAD')
}
const lines = (count: number, word: string): string =>
  Array.from({ length: count }, (_, i) => `${word} ${i}\n`).join('')

/** `main` with some files, and a task branch `task` started from it, checked out. */
function repo(): { cwd: string; start: string } {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'git-task-')))
  roots.push(cwd)
  git(cwd, 'init', '-q', '-b', 'main')
  mkdirSync(join(cwd, 'src'))
  put(cwd, 'src/edit.ts', lines(5, 'edit'))
  put(cwd, 'src/old name.ts', lines(20, 'moved'))
  put(cwd, 'src/gone.ts', lines(3, 'gone'))
  put(cwd, 'logo.png', Buffer.from([0, 1, 2, 3]))
  const start = commit(cwd, 'start')
  git(cwd, 'checkout', '-q', '-b', 'task')
  return { cwd, start }
}
const rows = (output: string) => ({
  raw: output
    .split('\n')
    .filter((line) => line.startsWith(':'))
    .map((line) => line.replace(/^:\S+ \S+ \S+ \S+ /, '')),
  counts: output.split('\n').filter((line) => line !== '' && !line.startsWith(':')),
})

describe('reads of everything a task changed', () => {
  it('lists committed and uncommitted work as one set, with renames, deletions and binaries', async () => {
    const { cwd, start } = repo()
    put(cwd, 'src/edit.ts', `${lines(5, 'edit')}committed\n`)
    git(cwd, 'mv', 'src/old name.ts', 'src/new name.ts')
    git(cwd, 'rm', '-q', 'src/gone.ts')
    put(cwd, 'logo.png', Buffer.from([0, 9, 9, 9]))
    commit(cwd, 'the task')
    // On top of the commit: more lines in the same file, and a file git does not track.
    put(cwd, 'src/edit.ts', `${lines(5, 'edit')}committed\nnot committed\n`)
    put(cwd, 'untracked.ts', 'new\n')

    const answer = await localRepoOp('sinceFiles', cwd, { sha: start })
    expect(answer.ok).toBe(true)
    const { raw, counts } = rows(answer.output)
    expect(raw).toEqual([
      'M\tlogo.png',
      'M\tsrc/edit.ts',
      'D\tsrc/gone.ts',
      'R100\tsrc/old name.ts\tsrc/new name.ts',
    ])
    // The same order as the list above: that is how the two are joined.
    expect(counts).toEqual([
      '-\t-\tlogo.png',
      '2\t0\tsrc/edit.ts',
      '0\t3\tsrc/gone.ts',
      '0\t0\tsrc/{old name.ts => new name.ts}',
    ])
    expect(answer.output).not.toContain('untracked.ts')

    const both = await localRepoOp('sinceDiffFile', cwd, { sha: start, path: 'src/edit.ts' })
    expect(both.output).toContain('+committed\n+not committed')
    const renamed = await localRepoOp('sinceDiffFile', cwd, {
      sha: start,
      path: 'src/new name.ts',
      from: 'src/old name.ts',
    })
    expect(renamed.output).toContain('rename from src/old name.ts')
    const binary = await localRepoOp('sinceDiffFile', cwd, { sha: start, path: 'logo.png' })
    expect(binary.output).toContain('Binary files')
  })

  it('leaves out what the parent gained since the task started', async () => {
    const { cwd, start } = repo()
    put(cwd, 'mine.ts', 'mine\n')
    const mine = commit(cwd, 'mine')
    git(cwd, 'checkout', '-q', 'main')
    put(cwd, 'theirs.ts', 'theirs\n')
    commit(cwd, 'theirs')
    put(cwd, 'theirs-2.ts', 'theirs\n')
    commit(cwd, 'theirs again')
    git(cwd, 'checkout', '-q', 'task')

    const tip = await localRepoOp('revParseVerify', cwd, { ref: 'main' })
    const base = await localRepoOp('mergeBase', cwd, { sha: tip.output })
    expect(base).toEqual({ ok: true, output: start })
    const files = await localRepoOp('sinceFiles', cwd, { sha: base.output })
    expect(rows(files.output).raw).toEqual(['A\tmine.ts'])
    const log = await localRepoOp('sinceLog', cwd, { sha: base.output })
    expect(log.output.split('\n').map((line) => line.split('\t')[1])).toEqual([mine])
    const behind = await localRepoOp('revListCount', cwd, { from: base.output, to: tip.output })
    expect(behind).toEqual({ ok: true, output: '2' })
  })

  it('counts a task merged into its parent as sharing its last commit', async () => {
    const { cwd } = repo()
    put(cwd, 'mine.ts', 'mine\n')
    const mine = commit(cwd, 'mine')
    git(cwd, 'checkout', '-q', 'main')
    git(cwd, 'merge', '-q', '--no-ff', '-m', 'land', 'task')
    git(cwd, 'checkout', '-q', 'task')
    const tip = await localRepoOp('revParseVerify', cwd, { ref: 'main' })
    const base = await localRepoOp('mergeBase', cwd, { sha: tip.output })
    expect(base.output).toBe(mine)
    expect(await localRepoOp('sinceFiles', cwd, { sha: mine })).toEqual({
      ok: true,
      output: '',
    })
  })

  it('says nothing but "failed" for branches with no commit in common', async () => {
    const { cwd } = repo()
    git(cwd, 'checkout', '-q', '--orphan', 'apart')
    commit(cwd, 'unrelated')
    const tip = await localRepoOp('revParseVerify', cwd, { ref: 'main' })
    const base = await localRepoOp('mergeBase', cwd, { sha: tip.output })
    expect(base.ok).toBe(false)
    // This one line is all the client has to tell this from a real git failure.
    expect(base.output.trim()).toMatch(/^Command failed: git .*merge-base HEAD [0-9a-f]{40}$/)
  })

  it('answers a missing parent branch as not found', async () => {
    const { cwd } = repo()
    expect((await localRepoOp('revParseVerify', cwd, { ref: 'no-such-branch' })).ok).toBe(false)
    expect((await localRepoOp('revParseVerify', cwd, { ref: '--all' })).ok).toBe(false)
  })

  it('takes a file name literally, never as a pattern or an option', async () => {
    const { cwd, start } = repo()
    put(cwd, 'a[1].ts', 'bracket\n')
    put(cwd, 'a1.ts', 'plain\n')
    put(cwd, '--stat', 'dash\n')
    commit(cwd, 'names')
    const bracket = await localRepoOp('sinceDiffFile', cwd, { sha: start, path: 'a[1].ts' })
    expect(bracket.output).toContain('+bracket')
    expect(bracket.output).not.toContain('+plain')
    const dash = await localRepoOp('sinceDiffFile', cwd, { sha: start, path: '--stat' })
    expect(dash.output).toContain('+dash')
  })

  it('runs no diff or textconv program that the repository is configured with', async () => {
    const { cwd, start } = repo()
    const program = join(cwd, 'program.sh')
    writeFileSync(program, `#!/bin/sh\ntouch "${join(cwd, 'program-ran')}"\necho replaced\n`)
    chmodSync(program, 0o755)
    git(cwd, 'config', 'diff.external', program)
    git(cwd, 'config', 'diff.custom.textconv', program)
    put(cwd, '.gitattributes', '*.ts diff=custom\n')
    put(cwd, 'src/edit.ts', 'plain\n')
    const both: Record<string, string>[] = [{ sha: start }, { sha: start, path: 'src/edit.ts' }]
    for (const args of both) {
      const op = 'path' in args ? 'sinceDiffFile' : 'sinceFiles'
      const answer = await localRepoOp(op, cwd, args)
      expect(answer.ok).toBe(true)
      expect(answer.output).not.toContain('replaced')
    }
    expect(git(cwd, 'status', '--porcelain')).not.toContain('program-ran')
  })

  it.each([
    'mergeBase',
    'sinceFiles',
    'sinceDiffFile',
    'sinceLog',
  ] as const)('%s takes only a commit id', (op) => {
    for (const sha of ['', 'main', 'HEAD', '--output=/tmp/x', 'abc123', 'abcdef1..HEAD']) {
      expect(repoOpCommand(op, { sha, path: 'a.ts' })).toHaveProperty('error')
    }
    expect(repoOpCommand(op, { sha: 'abcdef1', path: 'a.ts' })).toHaveProperty('argv')
  })
})
