import { describe, expect, it } from 'vitest'
import { rankedTaskStateSlots, taskStateWord } from './task-state'

const issue = (over: Record<string, unknown> = {}) => ({
  needsHuman: false,
  blocked: false,
  dependents: [],
  childCount: 0,
  childDoneCount: 0,
  ...over,
})

describe('rankedTaskStateSlots', () => {
  it('keeps the shared desktop/mobile rank under competing state', () => {
    const value = issue({
      needsHuman: true,
      blocked: true,
      dependents: [{ type: 'blocked-by' }],
      gitState: { shared: false, ahead: 3 },
      childCount: 5,
      childDoneCount: 2,
    })
    expect(rankedTaskStateSlots(value, { workingAgents: 2 }).map((slot) => slot.kind)).toEqual([
      'blocked',
      'blocking',
      'live',
      'merge',
      'subtree',
    ])
    // Nothing to decide while it is blocked, so its own flag does not ask yet.
    expect(taskStateWord(value, 2)).toEqual({ text: 'blocked', tone: 'alert' })
    const ready = { ...value, blocked: false }
    expect(taskStateWord(ready, 2)).toEqual({ text: 'Needs you', tone: 'attention' })
    // The shared list answers when it is read: the reason, or nothing.
    expect(taskStateWord(value, 2, null, 'failed')).toEqual({
      text: 'Needs you · failed',
      tone: 'alert',
    })
    expect(taskStateWord(ready, 2, null, null)?.text).toBe('blocking')
  })

  it('suppresses the merge axis on shared workspaces', () => {
    expect(
      rankedTaskStateSlots(issue({ gitState: { shared: true, ahead: 9 } }), {
        workingAgents: 0,
      }),
    ).toEqual([])
  })

  it('has nothing to land on a merged branch, whatever ahead last counted (POD-2151)', () => {
    const counted = { shared: false, ahead: 1 }
    const merged = issue({ gitState: { ...counted, merged: true } })
    expect(rankedTaskStateSlots(merged, { workingAgents: 0 })).toEqual([])
    expect(taskStateWord(merged, 0)).toBeNull()
    expect(taskStateWord(issue({ gitState: counted }), 0)).toEqual({
      text: '↑1 to land',
      tone: 'attention',
    })
  })
})
