import { NEEDS_YOU_REASONS } from '@podium/model/browser'
import { describe, expect, it } from 'vitest'
import { needsYouDot, needsYouInk } from './needs-you-icon'

describe('the color of a need', () => {
  it('is red for a failed agent only, and gold for every other reason or none', () => {
    const red = NEEDS_YOU_REASONS.filter((reason) => needsYouInk(reason) === 'text-destructive')
    expect(red).toEqual(['failed'])
    for (const reason of [...NEEDS_YOU_REASONS, null, undefined]) {
      const failed = reason === 'failed'
      expect(needsYouInk(reason)).toBe(failed ? 'text-destructive' : 'text-attention')
      expect(needsYouDot(reason)).toBe(failed ? 'bg-destructive' : 'bg-attention')
    }
  })
})
