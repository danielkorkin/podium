import { describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  Platform: { OS: 'ios', select: (values: Record<string, unknown>) => values.ios },
  DynamicColorIOS: vi.fn((dynamic) => ({ dynamic })),
  PlatformColor: vi.fn((name) => name),
}))
vi.mock('react-native', () => native)
vi.mock('./platform-colors', () => import('./platform-colors.native'))

import { contrastRatio as contrast } from './contrast.test-support'
import { grounds as surfaces } from './palette'
import { adaptiveColor, fadeDynamicColor } from './platform-colors.native'
import { proseColor, syntaxColor, syntaxPalette, syntaxScopeToken } from './syntax'

type Slots = { light: string; dark: string; highContrastLight: string; highContrastDark: string }
const slots = (value: string) => (value as unknown as { dynamic: Slots }).dynamic
const inks = {
  ...Object.fromEntries(
    Object.entries(syntaxScopeToken)
      .filter(([, t]) => t)
      .map(([s]) => [s, syntaxColor(s)]),
  ),
  inline: proseColor('code-inline'),
}

describe('native Increase Contrast values (no device verification)', () => {
  it('forwards all four required slots to DynamicColorIOS', () => {
    const values = ['#123456', '#abcdef', '#012345', '#fedcba'] as const
    expect(slots(adaptiveColor(...values))).toEqual({
      light: values[0],
      dark: values[1],
      highContrastLight: values[2],
      highContrastDark: values[3],
    })
    expect(native.DynamicColorIOS).toHaveBeenLastCalledWith(slots(adaptiveColor(...values)))
  })
  it.each(
    Object.entries(inks),
  )('code ink %s strengthens both inks and clears 7:1', (_name, value) => {
    const s = slots(value)
    for (const [normal, high, grounds] of [
      [s.light, s.highContrastLight, [surfaces.code.highLight, surfaces.card.highLight]],
      [s.dark, s.highContrastDark, [surfaces.code.highDark, surfaces.card.highDark]],
    ] as const) {
      expect(high).not.toBe(normal)
      for (const bg of grounds) {
        expect(contrast(high, bg)).toBeGreaterThanOrEqual(7)
        expect(contrast(high, bg)).toBeGreaterThan(contrast(normal, bg))
      }
    }
  })
  it('also measures the exported fallback syntax ink', () => {
    for (const [ink, ground] of [
      [syntaxPalette.highContrastLight.ink, surfaces.code.highLight],
      [syntaxPalette.highContrastDark.ink, surfaces.code.highDark],
    ] as const)
      expect(contrast(ink, ground)).toBeGreaterThanOrEqual(7)
  })
  it('preserves accessibility slots through fading', () => {
    const value = adaptiveColor('#123456', '#abcdef', '#012345', '#fedcba')
    const fade = (c: string) => `${c}80`
    expect(slots(fadeDynamicColor(value, 0.5, fade) ?? '')).toEqual(
      Object.fromEntries(Object.entries(slots(value)).map(([k, v]) => [k, fade(v)])),
    )
  })
  it('keeps the native non-iOS fallback dark', () => {
    native.Platform.OS = 'android'
    try {
      expect(adaptiveColor('#123456', '#abcdef', '#012345', '#fedcba')).toBe('#abcdef')
    } finally {
      native.Platform.OS = 'ios'
    }
  })
})
