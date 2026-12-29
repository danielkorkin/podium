import { ALL_ISSUE_STATUSES, isIssueStage } from '@podium/model'
import { describe, expect, it } from 'vitest'
import type { IssueTrpc } from './client'
import { ISSUE_COMMANDS } from './commands'

function client(row: object) {
  return {
    issues: {
      list: { query: async () => [row] },
      get: { query: async () => row },
      comments: { query: async () => [] },
      children: { query: async () => [row] },
      depReport: { query: async () => [row] },
      tree: { query: async () => ({ root: row, totalNodes: 1, omitted: 0 }) },
    },
  } as unknown as IssueTrpc
}

async function render(name: string, row: object) {
  const command = ISSUE_COMMANDS.find((entry) => entry.name === name)
  if (!command) throw new Error(`Missing ${name} command`)
  return (await command.run(client(row), name === 'list' ? {} : { id: '1' })).text
}

describe('CLI issue statuses', () => {
  it.each(
    ALL_ISSUE_STATUSES,
  )('keeps %s visible in list, show, children and tree', async (status) => {
    const closed = ['done', 'cancelled', 'duplicate', 'superseded'].includes(status)
    const row = {
      id: 'iss_1',
      seq: 1,
      title: 'Task',
      description: '',
      priority: 2,
      stage: isIssueStage(status) ? status : 'done',
      closedReason: closed ? status : undefined,
      closed,
      ready: !closed,
      blocked: false,
      needsHuman: false,
      blocksDeps: [],
      children: [],
      deps: [],
      dependents: [],
      sessions: [],
      omittedChildren: 0,
    }
    for (const command of ['list', 'children', 'tree', 'deps']) {
      const output = await render(command, row)
      expect(output).toContain(`[${status}]`)
      if (closed && command !== 'list') expect(output).toContain(`— ${status.toUpperCase()}`)
    }
    if (closed) expect(await render('show', row)).toContain(`status=${status}`)
    else expect(await render('show', row)).toContain(`stage=${status}`)
  })

  it.each([
    ['wontfix', 'cancelled'],
    ['dupe', 'duplicate'],
    ['obsolete', 'obsolete'],
  ])('preserves the outcome of legacy close reason %s', async (closedReason, status) => {
    const row = { seq: 1, title: 'Task', stage: 'done', closedReason, priority: 2 }
    expect(await render('list', row)).toContain(`[${status}]`)
    expect(await render('show', row)).toContain(`status=${status}`)
  })

  it('show names the other tasks on the same files and what git found (POD-22)', async () => {
    const pair = (over: object) => ({
      issue: { id: 'iss_2', displayRef: 'POD-2', title: 'Tides' },
      files: [{ path: 'src/a.ts' }],
      fileCount: 1,
      generatedCount: 0,
      merge: 'unknown',
      cut: false,
      ...over,
    })
    const row = { seq: 1, title: 'Task', stage: 'review', priority: 2, description: '' }
    const output = await render('show', {
      ...row,
      overlaps: [
        pair({ merge: 'conflict', files: [{ path: 'src/a.ts', conflict: true }], fileCount: 3 }),
        pair({ merge: 'clean' }),
        pair({}),
        pair({ files: [], fileCount: 0, cut: true }),
      ],
    })
    expect(output).toContain('POD-2 Tides: WOULD CONFLICT\n    src/a.ts (conflict)\n    and 2 more')
    expect(output).toContain('POD-2 Tides: no conflict so far')
    expect(output).toContain('POD-2 Tides: conflicts not checked')
    expect(output).toContain('POD-2 Tides: not compared\n    one of the two changes too many')
    expect(await render('show', row)).not.toContain('same files')
  })

  it('show tells the last test run, what limits it, and that none ran (POD-13)', async () => {
    const row = { seq: 1, title: 'Task', stage: 'review', priority: 2, description: '' }
    const state = { id: 'iss_1', updatedAt: '2026-12-28T10:00:00.000Z' }
    const run = {
      id: 'run-1',
      outcome: 'failed',
      counts: { passed: 4, failed: 2, skipped: 0 },
      failures: [{ suite: 'sums', name: 'adds' }],
      results: [],
      commit: 'abcdef0123456789',
      uncommitted: true,
      tree: 'f'.repeat(40),
      startedAt: '2026-12-28T10:00:00.000Z',
      endedAt: '2026-12-28T10:00:00.000Z',
    }
    const output = await render('show', { ...row, tests: { ...state, run, stale: true } })
    expect(output).toContain('tests: FAILED, 4 passed, 2 failed on abcdef0 with uncommitted')
    expect(output).toContain('STALE: The code has changed since this run.')
    expect(output).toContain('failed: sums › adds\n  and 1 more failed')
    expect(await render('show', { ...row, tests: state })).toContain('tests: NOT RUN')
    expect(await render('show', { ...row, tests: null })).not.toContain('tests:')
  })
})

describe('the exit code of a git action', () => {
  const action = ISSUE_COMMANDS.find((entry) => entry.name === 'action')
  const exit = async (kind: string, answer: object) =>
    await action?.run(
      { issues: { action: { mutate: async () => answer } } } as unknown as IssueTrpc,
      { id: '1', kind },
    )
  it.each(['rebase', 'pr', 'merge'])('%s: 0 done, 1 failed, 75 still waiting', async (kind) => {
    expect(await exit(kind, { ok: true, output: '' })).toMatchObject({
      text: `${kind}: OK`,
      exitCode: 0,
    })
    expect(await exit(kind, { ok: false, output: 'CONFLICT' })).toMatchObject({
      text: `${kind}: FAILED\nCONFLICT`,
      exitCode: 1,
    })
    expect(await exit(kind, { ok: false, waiting: true, output: '' })).toMatchObject({
      exitCode: 75,
    })
  })
})
