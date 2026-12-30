/** Apple hardware: its chords use ⌘ (Meta). Everywhere else they use Ctrl. */
export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
}

/**
 * The label for a ⌘/Ctrl chord, as the person in front of it would press it: `⌘K` on
 * Apple hardware, `Ctrl+K` on Windows and Linux. Handlers accept Meta on Apple and Ctrl
 * elsewhere; a label that always says ⌘ sends a Windows user looking for a key they lack.
 */
export function modChord(key: string): string {
  if (isApplePlatform()) return `⌘${key}`
  return `Ctrl+${key === '↵' ? 'Enter' : key}`
}

const KEY_LABEL: Record<string, string> = {
  esc: 'Esc',
  enter: '↵',
  tab: 'Tab',
  space: 'Space',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  backspace: '⌫',
}
const ARIA_KEY: Record<string, string> = {
  esc: 'Escape',
  enter: 'Enter',
  tab: 'Tab',
  space: 'Space',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  backspace: 'Backspace',
}

/** `mod+shift+k` as the keycaps to draw: ⌘ ⇧ K on Apple hardware, Ctrl Shift K elsewhere. */
export function shortcutKeys(shortcut: string): string[] {
  const apple = isApplePlatform()
  return shortcut.split('+').map((key) => {
    if (key === 'mod') return apple ? '⌘' : 'Ctrl'
    if (key === 'shift') return apple ? '⇧' : 'Shift'
    if (key === 'alt') return apple ? '⌥' : 'Alt'
    return KEY_LABEL[key] ?? key.toUpperCase()
  })
}

/** The same shortcut for `aria-keyshortcuts`. */
export function ariaShortcut(shortcut: string): string {
  return shortcut
    .split('+')
    .map((key) => {
      if (key === 'mod') return isApplePlatform() ? 'Meta' : 'Control'
      if (key === 'shift') return 'Shift'
      if (key === 'alt') return 'Alt'
      return ARIA_KEY[key] ?? key.toUpperCase()
    })
    .join('+')
}
