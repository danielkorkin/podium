import { describe, expect, it } from 'vitest'
import type { AnyCommandStatus } from './define'
import { conflictHandedOver, issueMergeStatus, issueRebaseStatus } from './issue-git'
import { commandStatusText } from './text'

const conflict = (files: string[], fileCount = files.length) => ({
  files,
  fileCount,
  ours: [],
  oursCount: 0,
  theirs: [],
  theirsCount: 0,
})

describe('a rebase that stopped on a conflict (POD-14)', () => {
  it('names its files, and how many more there are', () => {
    expect(issueRebaseStatus.detail?.({ output: 'git', conflict: conflict(['a.ts']) })).toEqual([
      'a.ts',
    ])
    const many = Array.from({ length: 10 }, (_, i) => `f${i}.ts`)
    expect(issueRebaseStatus.detail?.({ output: 'git', conflict: conflict(many, 90) })).toEqual([
      ...many.slice(0, 8),
      '… and 82 more',
    ])
  })

  it('keeps git’s own words when the machine named no files', () => {
    expect(issueRebaseStatus.detail?.({ output: 'CONFLICT in a.ts' })).toEqual(['CONFLICT in a.ts'])
  })

  it('reads who has it, and nothing from a result of another shape', () => {
    const handedOver = { sessionId: 's', at: '2026-12-28T10:00:00.000Z' }
    expect(conflictHandedOver({ handedOver })).toEqual(handedOver)
    for (const result of [undefined, null, 'x', {}, { handedOver: { sessionId: 1 } }])
      expect(conflictHandedOver(result)).toBeUndefined()
  })
})

describe('what became of the conflict since', () => {
  const at = '2026-12-28T10:00:00.000Z'
  const text = (result: object, view: AnyCommandStatus = issueRebaseStatus) =>
    commandStatusText(view, {
      kind: view.kind,
      status: 'failed',
      cancelRequested: false,
      error: { code: 'conflict', message: '' },
      result: { conflict: conflict(['a.ts']), ...result },
    })
  it('is a failure only while the rebase is still stopped', () => {
    expect(text({})).toMatchObject({ tone: 'failure', detail: ['a.ts'] })
    expect(text({ conflictNow: { state: 'stopped', at } }).line).toBe(text({}).line)
    const finished = text({ conflictNow: { state: 'finished', at } })
    expect(finished).toMatchObject({ tone: 'success' })
    expect(finished.line).toBe('The conflict was resolved and the rebase finished.')
    expect(finished).not.toHaveProperty('detail')
    expect(text({ conflictNow: { state: 'finished', at } }, issueMergeStatus).line).toContain(
      'Nothing is merged yet',
    )
    expect(text({ conflictNow: { state: 'aborted', at } })).toMatchObject({
      tone: 'neutral',
      line: expect.stringContaining('aborted'),
    })
  })
  it('says when the agent that has it left it stopped, and only that agent', () => {
    const conflictNow = { state: 'stopped', at, leftBy: 's' }
    const left = text({ conflictNow, handedOver: { sessionId: 's', at } })
    expect(left).toMatchObject({ tone: 'failure', detail: ['a.ts'] })
    expect(left.line).toContain('The agent ended its turn')
    expect(text({ conflictNow, handedOver: { sessionId: 'next', at } }).line).toBe(text({}).line)
  })
  it('ignores a result of another shape', () => {
    for (const conflictNow of [null, 'finished', { state: 'done', at }, { state: 'finished' }])
      expect(text({ conflictNow }).line).toBe(text({}).line)
  })
})
