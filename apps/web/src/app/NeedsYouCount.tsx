import { observer } from '@podium/client-graph/react'
import { needsYou } from '@podium/client-graph/worklist/needs-you'
import { needsYouCountLabel } from '@podium/model/browser'
import type { JSX } from 'react'
import { Hint } from '@/components/ui/hint'
import { Shortcut } from '@/components/ui/kbd'
import { ariaShortcut } from '@/lib/mod-chord'
import { nextNeedShortcut, useNextNeed } from './open-need'
import { useWorklistPool } from './store-worklist-pool'

/**
 * How many need you, on every screen, and the way to the longest-waiting one.
 * Not drawn when nothing does: a zero would ask for attention to say it needs none.
 */
export const NeedsYouCount = observer(function NeedsYouCount(): JSX.Element | null {
  const pool = useWorklistPool()
  const goNext = useNextNeed()
  const count = pool ? needsYou(pool).count : 0
  if (count === 0) return null
  const label = needsYouCountLabel(count)
  const shortcut = nextNeedShortcut()
  return (
    <Hint label="Go to the one waiting longest" shortcut={shortcut} side="bottom">
      <button
        type="button"
        data-pressable
        className="topbar-needs"
        data-testid="needs-you-count"
        aria-label={`${label}. Go to the next one`}
        aria-keyshortcuts={ariaShortcut(shortcut)}
        onClick={goNext}
      >
        <span className="topbar-needs-count">{count > 99 ? '99+' : count}</span>
        <span className="topbar-needs-words">{label.slice(String(count).length + 1)}</span>
        <Shortcut keys={shortcut} className="topbar-needs-keys" />
      </button>
    </Hint>
  )
})
