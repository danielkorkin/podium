import { describe, expect, it } from 'vitest'
import { color, leading, spring, tracking } from './theme'

/** Relative luminance, good enough to order two surfaces on the same ramp. */
function luma(hex: string): number {
  const n = Number.parseInt(hex.replace('#', ''), 16)
  return 0.2126 * ((n >> 16) & 0xff) + 0.7152 * ((n >> 8) & 0xff) + 0.0722 * (n & 0xff)
}

describe('surfaces', () => {
  it('steps up from the ground: a card and a sheet are lighter than the screen', () => {
    for (const tier of [color.card, color.sheet, color.raised, color.surface]) {
      expect(luma(tier)).toBeGreaterThan(luma(color.bg))
    }
  })

  it('lays the conversation field on the ground itself, not a grey step above it', () => {
    expect(color.engraved).toBe(color.bg)
  })
})

describe('the accent', () => {
  const BISQUE = '#d9b477'

  it('fills with the brand gold, and writes with one gold that can be read', () => {
    expect(color.accent).toBe(BISQUE)
    expect(color.needsYou).toBe(BISQUE)
    expect(color.accentTint).toBe(color.needsYouText)
  })

  it('has retired Superade Yellow from the phone entirely', () => {
    for (const value of Object.values(color).flat()) {
      expect(value).not.toMatch(/#f5c518|#e3ba52|#f59e0b/i)
      expect(value).not.toContain('245, 197, 24')
      expect(value).not.toContain('245, 158, 11')
    }
  })

  it('carries dark ink on the fill, never white', () => {
    expect(luma(color.accent)).toBeGreaterThan(luma(color.onAccent))
  })
})

describe('native iOS feel tokens', () => {
  it('uses the non-linear iOS leading table for UI text', () => {
    const sizes = [34, 28, 22, 20, 17, 16, 15, 13, 12, 11] as const
    expect(sizes.map((size) => leading(size))).toEqual([41, 34, 28, 25, 22, 21, 20, 18, 16, 13])
  })

  it('keeps the intentionally roomier prose leading', () => {
    expect(leading(17, 'prose')).toBe(25)
    expect(leading(15, 'prose')).toBe(22)
  })

  it('tracks tightly at text sizes and loosely at display sizes', () => {
    expect(tracking[12]).toBe(0)
    expect(tracking[17]).toBeLessThan(0)
    expect(tracking[28]).toBeGreaterThan(0)
  })

  it('publishes physical spring constants instead of legacy tuning knobs', () => {
    expect(spring.smooth).toEqual({ stiffness: 158, damping: 25, mass: 1 })
    expect(spring.snappy).toEqual({ stiffness: 158, damping: 21.4, mass: 1 })
    expect(spring.press).toEqual({ stiffness: 322, damping: 36, mass: 1 })
  })
})
