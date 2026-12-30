import { useUi } from '@podium/client-core/react'
import type { MobxPool } from '@podium/client-graph'
import { observer } from '@podium/client-graph/react'
import { needsYou } from '@podium/client-graph/worklist/needs-you'
import { needsYouQuestion, needsYouTitle } from '@podium/client-graph/worklist/needs-you-question'
import { X } from 'lucide-react'
import { type JSX, useState } from 'react'
import { nextNeedShortcut, openNeed } from '@/app/open-need'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Shortcut } from '@/components/ui/kbd'
import { NeedsYouIcon } from '@/lib/needs-you-icon'
import { cn } from '@/lib/utils'
import { NeedWords } from './NeedWords'

/**
 * AFTER YOU ANSWER, THE NEXT ONE. It appears when the agent on screen stops
 * needing you while you are looking at it, names the next one, and goes when
 * you do, when this agent asks again, or when nobody else waits.
 */
export function NextNeedLine(props: {
  sessionId: string
  /** This agent's panel is the one on screen. */
  active: boolean
  /** Over the terminal, which must not change size, instead of in the column. */
  floating?: boolean
}): JSX.Element | null {
  const pool = useWorklistPool()
  // Mounted per visit, so what happened while it was hidden is not "you answered".
  return pool && props.active ? <Visit key={props.sessionId} pool={pool} {...props} /> : null
}

const Visit = observer(function Visit({
  pool,
  sessionId,
  floating = false,
}: {
  pool: MobxPool
  sessionId: string
  floating?: boolean
}): JSX.Element | null {
  const ui = useUi()
  const needs = needsYou(pool)
  const asks = needs.entries.some((need) => need.sessionId === sessionId)
  const [asked, setAsked] = useState(asks)
  const [answered, setAnswered] = useState(false)
  if (asks !== asked) {
    setAsked(asks)
    setAnswered(!asks)
  }
  const next = answered ? needs.next({ sessionId }) : undefined
  if (!next) return null
  const line = (
    <div
      data-testid="next-need"
      role="status"
      className={cn(
        'flex h-9 min-w-0 items-center gap-2 rounded-lg border border-border-strong bg-popover pr-1 pl-3 type-secondary text-muted-foreground',
        floating
          ? 'absolute top-2 right-3 z-[4] max-w-[min(520px,calc(100%-24px))] shadow-popover'
          : 'relative z-[1] w-full',
      )}
    >
      <span className="flex-none font-medium text-foreground">Next</span>
      <NeedsYouIcon reason={next.reason} size={14} />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-foreground">{needsYouTitle(pool, next)}</span>
        {' · '}
        <NeedWords reason={next.reason} question={needsYouQuestion(pool, next)} />
      </span>
      <Button type="button" variant="outline" size="xs" onClick={() => openNeed(next, ui)}>
        Go to it
        <span aria-hidden="true">
          <Shortcut keys={nextNeedShortcut()} />
        </span>
      </Button>
      <IconButton label="Dismiss" size="xs" onClick={() => setAnswered(false)}>
        <X aria-hidden="true" />
      </IconButton>
    </div>
  )
  // In chat it takes the message box's own column, clear of the card above it.
  return floating ? line : <div className="chat-composer-dock flex-none pt-2">{line}</div>
})
