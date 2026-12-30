import { afterEach, describe, expect, it, vi } from 'vitest'
import { ariaShortcut, modChord, shortcutKeys } from './mod-chord'

describe('modChord', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses ⌘ on Apple hardware', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: '' })
    expect(modChord('K')).toBe('⌘K')
    expect(modChord('↵')).toBe('⌘↵')
  })

  it('uses Ctrl on Windows and Linux', () => {
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: '' })
    expect(modChord('K')).toBe('Ctrl+K')
    expect(modChord('↵')).toBe('Ctrl+Enter')
  })
})

describe('shortcutKeys', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('draws and announces the keys of each platform', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: '' })
    expect(shortcutKeys('mod+shift+k')).toEqual(['⌘', '⇧', 'K'])
    expect(ariaShortcut('mod+enter')).toBe('Meta+Enter')
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: '' })
    expect(shortcutKeys('mod+shift+k')).toEqual(['Ctrl', 'Shift', 'K'])
    expect(ariaShortcut('mod+enter')).toBe('Control+Enter')
  })
})
