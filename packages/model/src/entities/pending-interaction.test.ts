import { describe, expect, it } from 'vitest'
import { InteractionKind, podiumCanAnswer } from './pending-interaction'

describe('whether Podium can answer an ask', () => {
  it('answers every kind whose driver takes the answer', () => {
    for (const kind of InteractionKind.options)
      expect(podiumCanAnswer({ kind, answerable: 'structured' }), kind).toBe(true)
  })

  it('cannot type an answer to a permission, or to a recovery that holds the session in startup', () => {
    const typed = (kind: InteractionKind, payload?: unknown) =>
      podiumCanAnswer({ kind, answerable: 'keystroke-emulated', payload })
    expect(typed('permission')).toBe(false)
    expect(typed('recovery', { reason: 'trust-prompt' })).toBe(false)
    expect(typed('recovery', { reason: 'cache-miss' })).toBe(false)
    expect(typed('recovery', { reason: 'context-overflow' })).toBe(true)
    expect(typed('recovery', null)).toBe(true)
    for (const kind of ['question', 'plan-approval', 'elicitation', 'login'] as const)
      expect(typed(kind), kind).toBe(true)
  })
})
