import { BOARD_SHORTCUTS, shortcutGlyph } from '@/features/issues/board-shortcuts'
import { isApplePlatform, shortcutKeys } from '@/lib/mod-chord'
import { isMacNativeShell, nativeDesktopBridge } from '@/lib/nativeDesktop'
import { nextNeedShortcut } from './open-need'

/** Ask for the list from the menu, the command palette or `?`. */
export const KEYBOARD_SHORTCUTS_EVENT = 'podium:keyboard-shortcuts'

export function openKeyboardShortcuts(): void {
  window.dispatchEvent(new Event(KEYBOARD_SHORTCUTS_EVENT))
}

export interface ShortcutEntry {
  label: string
  /** One or more ways to press it, each a run of keycaps. */
  keys: string[][]
  /** When it works, if not always. */
  when?: string
}

export interface ShortcutSection {
  title: string
  entries: ShortcutEntry[]
}

/**
 * Every shortcut that works on this device. A browser keeps ⌘N, ⌘B and ⌘1 to ⌘9
 * for itself, so those appear only in the desktop app.
 */
export function keyboardShortcuts({
  palette = true,
}: {
  palette?: boolean
} = {}): ShortcutSection[] {
  const desktop = nativeDesktopBridge() !== undefined
  const macApp = isMacNativeShell()
  const one = (shortcut: string): string[][] => [shortcutKeys(shortcut)]
  const mod = isApplePlatform() ? '⌘' : 'Ctrl'

  return [
    {
      title: 'Anywhere',
      entries: [
        { label: 'Go to the next one who needs you', keys: one(nextNeedShortcut()) },
        ...(palette ? [{ label: 'Search and commands', keys: one('mod+k') }] : []),
        ...(desktop ? [{ label: 'New task', keys: one('mod+n') }] : []),
        { label: 'Filter the task list', keys: one('mod+f') },
        { label: 'Settings', keys: one('mod+,') },
        ...(desktop
          ? [
              { label: 'Open or fold the flight deck', keys: one('mod+b') },
              { label: 'Open or close the side panel', keys: one('mod+alt+b') },
              { label: 'Close the tab', keys: one('mod+w') },
            ]
          : []),
        ...(macApp
          ? [
              {
                label: 'Jump to a task in the list',
                keys: [
                  ['⌘', '1'],
                  ['⌘', '9'],
                ],
                when: 'hold ⌘',
              },
            ]
          : []),
        { label: 'Show this list', keys: [['?']], when: 'not while typing' },
      ],
    },
    {
      title: 'In a session',
      entries: [
        { label: 'Write a message', keys: [[mod, '/'], ...(desktop ? one('mod+l') : [])] },
        ...(desktop
          ? [{ label: 'Switch between chat and terminal', keys: one('mod+shift+l') }]
          : []),
        { label: 'Send', keys: one('enter') },
        { label: 'New line', keys: one('shift+enter') },
      ],
    },
    {
      title: 'On the Tasks page',
      entries: BOARD_SHORTCUTS.filter((entry) => entry.action.kind !== 'help').map((entry) => ({
        label: entry.label,
        keys: entry.keys.map((key) => [shortcutGlyph(key)]),
        ...(entry.needsFocus ? { when: 'on a task' } : {}),
      })),
    },
    {
      title: 'In a file or a form',
      entries: [
        { label: 'Save the file', keys: one('mod+s') },
        { label: 'Send the form', keys: one('mod+enter') },
        { label: 'Close or go back', keys: [[shortcutGlyph('Escape')]] },
      ],
    },
  ]
}

/** `?` belongs to whoever is typing, and to the Tasks page, which has a list of its own. */
export function isShortcutListKey(event: KeyboardEvent): boolean {
  if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey) return false
  if (event.defaultPrevented) return false
  const el = event.target
  if (!(el instanceof HTMLElement)) return true
  if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false
  if (el.closest('.xterm, .term, [data-terminal]')) return false
  return document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') === null
}
