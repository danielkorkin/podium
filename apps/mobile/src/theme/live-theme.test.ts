import { expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  Platform: {
    OS: 'ios',
    select: (values: Record<string, unknown>) => values.ios ?? values.default,
  },
  PlatformColor: (name: string) => ({ semantic: [name] }),
  DynamicColorIOS: (dynamic: unknown) => ({ dynamic }),
  Appearance: { getColorScheme: vi.fn(() => 'light') },
}))
vi.mock('react-native', () => native)
vi.mock('./platform-colors', () => import('./platform-colors.native'))

import { alpha } from './mix'
import { color } from './theme'

it('makes every color follow the appearance, even in module-level styles', () => {
  for (const [name, token] of Object.entries(color)) {
    // Fills with one color in both appearances: gold and its dark text, Claude, a sent message.
    if (typeof token !== 'object' || Array.isArray(token)) {
      expect(name).toMatch(
        /^on[A-Z]|^accent(Text|Gradient)?$|^needsYou$|^claude$|^userBubbleGradient$|^scrim|^shadow|^clear$/,
      )
      continue
    }
    expect((token as unknown as { dynamic: Record<string, string> }).dynamic, name).toHaveProperty(
      'light',
    )
  }
  expect(native.Appearance.getColorScheme).not.toHaveBeenCalled()
})

it('preserves both appearances and contrast variants when fading signal text', () => {
  const faded = alpha(color.accentTint, 0.5) as unknown as { dynamic: Record<string, string> }
  expect(Object.keys(faded.dynamic)).toEqual([
    'light',
    'dark',
    'highContrastLight',
    'highContrastDark',
  ])
  expect(faded.dynamic.light).not.toBe(faded.dynamic.dark)
  for (const value of Object.values(faded.dynamic)) expect(value).toMatch(/^rgba\(/)
})
