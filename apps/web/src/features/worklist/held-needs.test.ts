import type { NeedsYouEntry } from '@podium/client-graph/worklist/needs-you'
import { describe, expect, it } from 'vitest'
import { heldSlots, liveSlots, newSince, orderWithNew } from './held-needs'

const need = (key: string, reason: NeedsYouEntry['reason'] = 'answer'): NeedsYouEntry => ({
  key,
  issueId: `task-${key}`,
  sessionId: key,
  reason,
  sinceMs: 1,
})
const shown = (slots: ReturnType<typeof liveSlots>) =>
  slots.map((slot) => (slot.gone ? `(${slot.need.key})` : slot.need.key))

describe('the needs-you places while the pointer is near', () => {
  const start = liveSlots([need('a'), need('b'), need('c')])

  it('keeps the place of a resolved one, so the next does not slide under the pointer', () => {
    expect(shown(heldSlots(start, [need('a'), need('c')]))).toEqual(['a', '(b)', 'c'])
  })

  it('adds nothing and reorders nothing, and counts what is new', () => {
    const now = [need('z'), need('c'), need('a'), need('b')]
    expect(shown(heldSlots(start, now))).toEqual(['a', 'b', 'c'])
    expect(newSince(start, now)).toBe(1)
  })

  it('fills the place again when the same one asks again, with its new reason', () => {
    const held = heldSlots(heldSlots(start, [need('a')]), [need('a'), need('b', 'failed')])
    expect(shown(held)).toEqual(['a', 'b', '(c)'])
    expect(held[1]?.need.reason).toBe('failed')
  })
})

describe('the project order while the pointer is near', () => {
  it('stays as it was found, without what left and with what is new last', () => {
    expect(orderWithNew(['a', 'b', 'c'], ['c', 'new', 'a'])).toEqual(['a', 'c', 'new'])
  })
})
