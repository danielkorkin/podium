import { describe, expect, it } from 'vitest'
import { contrastRatio } from './contrast.test-support'
import { fills, grounds, inks, onGold, type Swatch } from './palette'

const LOOKS = [
  ['light', 4.5],
  ['dark', 4.5],
  ['highLight', 7],
  ['highDark', 7],
] as const satisfies readonly (readonly [keyof Swatch, number])[]

describe.each(LOOKS)('%s', (look, least) => {
  it.each(Object.entries(inks))(`%s reads at ${least}:1 on every ground`, (_ink, ink) => {
    for (const [name, ground] of Object.entries(grounds)) {
      expect(contrastRatio(ink[look], ground[look]), `on ${name}`).toBeGreaterThanOrEqual(least)
    }
  })

  it('reads on a gold button and in a message the person wrote', () => {
    for (const ink of Object.values(onGold)) {
      expect(contrastRatio(ink, fills.gold[look])).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrastRatio('#ffffff', fills.bubble[look])).toBeGreaterThanOrEqual(least)
  })

  it('shows every state dot and the edge of a gold button at 3:1', () => {
    for (const fill of [fills.goldEdge, fills.blue, fills.red, fills.review]) {
      for (const ground of [grounds.ground, grounds.card, grounds.sheet]) {
        expect(contrastRatio(fill[look], ground[look])).toBeGreaterThanOrEqual(3)
      }
    }
  })
})
