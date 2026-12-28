import { describe, expect, it } from 'vitest'
import { conflictHandedOver, issueRebaseStatus } from './issue-git'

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
