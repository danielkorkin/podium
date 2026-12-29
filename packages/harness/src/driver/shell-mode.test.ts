import { describe, expect, it } from 'vitest'
import { shellCommandOf, shellModeSupported } from './shell-mode.js'

describe('shell mode (POD-119)', () => {
  it('is declared where the program has one, and not for headless Claude', () => {
    expect(shellModeSupported('claude-code', 'generic-pty')).toBe(true)
    expect(shellModeSupported('claude-code', 'claude-pty')).toBe(true)
    expect(shellModeSupported('codex', 'codex-app-server')).toBe(true)
    expect(shellModeSupported('opencode', 'opencode2-server')).toBe(true)
    expect(shellModeSupported('claude-code', 'claude-sdk')).toBe(false)
    expect(shellModeSupported('codex', 'headless')).toBe(false)
    expect(shellModeSupported('grok', 'toString')).toBe(false)
  })

  it('runs only what a person typed, never another sender or a message with files', () => {
    expect(shellCommandOf({ text: '!ls' }, 'human')).toBe('ls')
    expect(shellCommandOf({ text: '!ls' }, 'controller')).toBe('ls')
    for (const origin of ['mail', 'steward', 'auto_continue', 'system'] as const)
      expect(shellCommandOf({ text: '!ls' }, origin)).toBeUndefined()
    const file = { path: '/tmp/a.png', filename: 'a.png', mediaType: 'image/png' }
    expect(shellCommandOf({ text: '!ls', attachments: [file] as never }, 'human')).toBeUndefined()
  })
})
