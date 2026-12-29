import { useUi } from '@podium/client-core/react'
import type { JSX } from 'react'
import { Fragment, useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { useFeature } from '@/lib/use-feature'
import {
  isShortcutListKey,
  KEYBOARD_SHORTCUTS_EVENT,
  keyboardShortcuts,
  type ShortcutEntry,
} from './keyboard-shortcuts'

/** Every shortcut that works here: `?`, the command palette or the desktop menu. */
export function KeyboardShortcuts(): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const ui = useUi()
  useEffect(() => {
    const show = (): void => setOpen(true)
    const onKey = (event: KeyboardEvent): void => {
      if (!isShortcutListKey(event) || ui.view === 'issues') return
      event.preventDefault()
      show()
    }
    window.addEventListener(KEYBOARD_SHORTCUTS_EVENT, show)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener(KEYBOARD_SHORTCUTS_EVENT, show)
      window.removeEventListener('keydown', onKey)
    }
  }, [ui])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl" data-testid="keyboard-shortcuts">
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <ShortcutSections />
      </DialogContent>
    </Dialog>
  )
}

function ShortcutSections(): JSX.Element {
  const sections = keyboardShortcuts({ palette: useFeature('command-palette') })
  return (
    <div className="shortcut-sections">
      {sections.map((section) => (
        <section key={section.title}>
          <h3>{section.title}</h3>
          <dl>
            {section.entries.map((entry) => (
              <ShortcutRow key={entry.label} entry={entry} />
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

function ShortcutRow({ entry }: { entry: ShortcutEntry }): JSX.Element {
  return (
    <div className="shortcut-row">
      <dt>
        {entry.label}
        {entry.when && <span className="shortcut-when">{entry.when}</span>}
      </dt>
      <dd>
        {entry.keys.map((keys, at) => (
          <Fragment key={keys.join('+')}>
            {at > 0 && <span className="shortcut-or">{entry.when === 'hold ⌘' ? 'to' : 'or'}</span>}
            {keys.map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </Fragment>
        ))}
      </dd>
    </div>
  )
}
