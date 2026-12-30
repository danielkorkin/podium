import { MachineQueryError } from '@podium/client-core/machine-queries'
import { describe, expect, it, vi } from 'vitest'
import {
  changeTotals,
  mergeUntracked,
  parseSinceFiles,
  readTaskChanges,
  type TaskChangesPorts,
} from './task-changes'

const A = 'a'.repeat(10)
const B = 'b'.repeat(10)
const NONE = '0'.repeat(10)
// What git prints, as apps/daemon/src/control/git-task-reads.test.ts reads it from a real repository.
const LIST = [
  `:100644 100644 ${A} ${B} M\tlogo.png`,
  `:100644 100644 ${A} ${NONE} M\tsrc/edit.ts`,
  `:100644 000000 ${A} ${NONE} D\tsrc/gone.ts`,
  `:100644 100644 ${A} ${B} R090\tsrc/old name.ts\tsrc/new name.ts`,
  '-\t-\tlogo.png',
  '2\t0\tsrc/edit.ts',
  '0\t3\tsrc/gone.ts',
  '4\t1\tsrc/{old name.ts => new name.ts}',
].join('\n')

const ok = (output: string) => ({ ok: true, output })
const SHA = 'c'.repeat(40)
const BASE = 'd'.repeat(40)
const ports = (over: Partial<TaskChangesPorts> = {}): TaskChangesPorts => ({
  commitOf: vi.fn(async () => ok(SHA)),
  countCommits: vi.fn(async () => ok('3')),
  mergeBase: vi.fn(async () => ok(BASE)),
  sinceFiles: vi.fn(async () => ok(LIST)),
  sinceLog: vi.fn(async () => ok(`eeeeeee\t${'e'.repeat(40)}\t2026-08-18T09:00:00Z\tAda\tSubject`)),
  ...over,
})
const read = (over?: Partial<TaskChangesPorts>, parent: string | null = 'main') =>
  readTaskChanges({ root: '/w' }, parent, ports(over))

describe('the files of a task', () => {
  it('joins what happened to a file with its line counts, renames included', () => {
    expect(parseSinceFiles(LIST)).toEqual([
      expect.objectContaining({ path: 'logo.png', x: 'M', binary: true, contents: `${A}..${B}` }),
      expect.objectContaining({ path: 'src/edit.ts', added: 2, removed: 0 }),
      expect.objectContaining({ path: 'src/gone.ts', x: 'D', added: 0, removed: 3 }),
      expect.objectContaining({
        path: 'src/new name.ts',
        renamedFrom: 'src/old name.ts',
        added: 4,
        removed: 1,
      }),
    ])
    // A file edited on disk has no id yet, so nothing can be said about it from the list.
    expect(parseSinceFiles(LIST)[1]).not.toHaveProperty('contents')
  })

  it('lists a conflicted file once, as conflicted, and ignores a warning after the list', () => {
    const files = parseSinceFiles(
      [
        `:000000 100644 ${NONE} ${NONE} U\tboth.ts`,
        `:100644 100644 ${A} ${NONE} M\tboth.ts`,
        '5\t1\tboth.ts',
        'warning: in the working copy of both.ts, LF will be replaced',
      ].join('\n'),
    )
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ path: 'both.ts', x: 'U', added: 5, removed: 1 })
  })

  it('adds new files git does not track, and says how many have no line count', () => {
    const files = mergeUntracked(parseSinceFiles(LIST), [
      { x: '?', y: '?', path: 'new.ts', untracked: true },
      { x: ' ', y: 'M', path: 'src/edit.ts', untracked: false },
    ])
    expect(files.map((file) => file.path)).toEqual([
      'logo.png',
      'src/edit.ts',
      'src/gone.ts',
      'src/new name.ts',
      'new.ts',
    ])
    expect(changeTotals(files)).toEqual({ files: 5, added: 6, removed: 4, uncounted: 2 })
  })
})

describe('the comparison with the parent branch', () => {
  it('compares with the common commit, never with the parent’s newest', async () => {
    const reads = ports()
    const answer = await readTaskChanges({ root: '/w' }, 'main', reads)
    expect(answer).toMatchObject({ kind: 'compared', base: BASE, behind: 3 })
    expect(reads.mergeBase).toHaveBeenCalledWith({ root: '/w', sha: SHA })
    expect(reads.sinceFiles).toHaveBeenCalledWith({ root: '/w', sha: BASE })
    expect(reads.sinceLog).toHaveBeenCalledWith({ root: '/w', sha: BASE })
    expect(reads.countCommits).toHaveBeenCalledWith({ root: '/w', from: BASE, to: SHA })
  })

  it('asks git nothing without a parent branch', async () => {
    const commitOf = vi.fn()
    expect(await read({ commitOf }, null)).toEqual({ kind: 'no-parent' })
    expect(commitOf).not.toHaveBeenCalled()
  })

  it('names the parent when this repository has no such branch', async () => {
    const commitOf = async () => ({ ok: false, output: 'Command failed: git rev-parse' })
    expect(await read({ commitOf })).toEqual({ kind: 'parent-missing', parent: 'main' })
  })

  it('tells branches with no common commit from a git failure', async () => {
    const said = `Command failed: git merge-base HEAD ${SHA}`
    expect(await read({ mergeBase: async () => ({ ok: false, output: `${said}\n` }) })).toEqual({
      kind: 'no-common-commit',
      parent: 'main',
    })
    await expect(
      read({ mergeBase: async () => ({ ok: false, output: `${said}\nfatal: bad object` }) }),
    ).rejects.toThrow('bad object')
  })

  it.each([
    'invalid',
    'unknown-kind',
    'machine-too-old',
  ] as const)('reads a refusal of "%s" as an older Podium on the machine', async (reason) => {
    const mergeBase = async () => {
      throw new MachineQueryError(reason, 'no')
    }
    expect(await read({ mergeBase })).toEqual({ kind: 'old-machine' })
  })

  it('keeps every other failure a failure', async () => {
    const mergeBase = async () => {
      throw new MachineQueryError('machine-offline', 'laptop is offline')
    }
    await expect(read({ mergeBase })).rejects.toThrow('laptop is offline')
    await expect(read({ sinceFiles: async () => ({ ok: false, output: 'cut' }) })).rejects.toThrow(
      'cut',
    )
  })

  it('says when a task has more commits than are listed', async () => {
    const line = `eeeeeee\t${'e'.repeat(40)}\t2026-08-18T09:00:00Z\tAda\tSubject`
    const answer = await read({
      sinceLog: async () => ok(Array.from({ length: 201 }, () => line).join('\n')),
    })
    expect(answer).toMatchObject({ kind: 'compared', moreCommits: true })
    expect(answer.kind === 'compared' && answer.commits).toHaveLength(200)
  })
})
