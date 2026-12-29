import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_SHORTCUTS } from '@/features/issues/board-shortcuts'
import { isShortcutListKey, keyboardShortcuts } from './keyboard-shortcuts'

const desktop = globalThis as { __PODIUM_DESKTOP__?: { platform: string } }
afterEach(() => {
  delete desktop.__PODIUM_DESKTOP__
  document.body.replaceChildren()
})

const anywhere = () => keyboardShortcuts()[0]!.entries.map((e) => e.label)
const labels = () => keyboardShortcuts().flatMap((s) => s.entries.map((e) => e.label))

describe('the list of keyboard shortcuts', () => {
  it('leaves out what a browser keeps for itself', () => {
    expect(anywhere()).toContain('Go to the next one who needs you')
    expect(anywhere()).not.toContain('New task')
    desktop.__PODIUM_DESKTOP__ = { platform: 'windows' }
    expect(anywhere()).toContain('New task')
    expect(anywhere()).toContain('Open or fold the flight deck')
  })

  it('has every key of the Tasks page', () => {
    for (const entry of BOARD_SHORTCUTS)
      if (entry.action.kind !== 'help') expect(labels()).toContain(entry.label)
  })

  it('names nothing twice in one section', () => {
    desktop.__PODIUM_DESKTOP__ = { platform: 'macos' }
    for (const section of keyboardShortcuts()) {
      const names = section.entries.map((e) => e.label)
      expect(new Set(names).size).toBe(names.length)
    }
  })

  it('leaves ? to whoever is typing', () => {
    const asked: boolean[] = []
    const listen = (e: KeyboardEvent) => void asked.push(isShortcutListKey(e))
    window.addEventListener('keydown', listen)
    for (const tag of ['button', 'input', 'textarea']) {
      const el = document.body.appendChild(document.createElement(tag))
      el.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))
    }
    window.removeEventListener('keydown', listen)
    expect(asked).toEqual([true, false, false])
  })
})
