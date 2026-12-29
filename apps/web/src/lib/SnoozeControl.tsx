import { useCommands } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { isSnoozed, snoozeUntil1h, snoozeUntilTomorrow5am } from '@podium/model/browser'
import { AlarmClock, AlarmClockOff } from 'lucide-react'
import { type JSX, useState } from 'react'
import type { Trpc } from '@/app/trpc'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { useDeadlineNow } from './clock-hooks'
import { cn } from './utils'

const COARSE_POINTER =
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(hover: none)').matches
    : false

/** Snooze toggle + hover menu. Direct click (mouse) → snooze until next message
 *  (or un-snooze). Hover, a touch tap or a key press → the "Snooze for" menu. */
export function SnoozeControl({
  session,
  className,
  iconSize = 13,
  dimmed = true,
}: {
  session: SessionView
  className?: string
  iconSize?: number
  /** When true (sidebar), the un-snoozed icon is muted; the open-session toolbar
   *  passes false so it reads as a normal, full-strength control. */
  dimmed?: boolean
}): JSX.Element {
  const { setSnooze, clearSnooze } = {
    setSnooze: useCommands<Trpc>().sessions.snooze,
    clearSnooze: useCommands<Trpc>().sessions.clearSnooze,
  }
  const now = useDeadlineNow(
    session.snoozedUntil && session.snoozedUntil !== 'forever'
      ? Date.parse(session.snoozedUntil)
      : undefined,
  )
  const snoozed = isSnoozed(session, now)
  const [open, setOpen] = useState(false)
  const id = session.sessionId

  const wakeLabel = snoozed
    ? session.snoozedUntil
      ? `Snoozed until ${new Date(session.snoozedUntil).toLocaleString()} — click to un-snooze`
      : 'Snoozed until next message — click to un-snooze'
    : 'Snooze'

  return (
    <DropdownMenu
      modal={false}
      open={open}
      // A press is ours, below: with a mouse it snoozes rather than opening the
      // menu that hovering has already shown.
      onOpenChange={(next, details) => details.reason !== 'trigger-press' && setOpen(next)}
    >
      <DropdownMenuTrigger
        openOnHover
        delay={0}
        closeDelay={140}
        render={
          <IconButton
            label={wakeLabel}
            hint={false}
            aria-pressed={snoozed}
            className={cn(
              'flex-none rounded-none',
              snoozed ? 'text-text-strong' : dimmed && 'text-text-dim hover:text-foreground',
              className,
            )}
            onClick={(event) => {
              // A keyboard press has no click count. It cannot hover, so it opens the menu.
              if (COARSE_POINTER || event.detail === 0) {
                setOpen(!open)
                return
              }
              setOpen(false)
              if (snoozed) void clearSnooze(id)
              else void setSnooze(id, null)
            }}
          >
            {snoozed ? (
              <AlarmClockOff size={iconSize} aria-hidden="true" />
            ) : (
              <AlarmClock size={iconSize} aria-hidden="true" />
            )}
          </IconButton>
        }
      />
      <DropdownMenuContent align="end" className="w-auto min-w-[160px]">
        <DropdownMenuGroup>
          <DropdownMenuLabel>SNOOZE FOR</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => void setSnooze(id, snoozeUntil1h(Date.now()))}>
            1 hour
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void setSnooze(id, snoozeUntilTomorrow5am(Date.now()))}>
            Until tomorrow
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void setSnooze(id, null)}>
            Until next message
          </DropdownMenuItem>
          {snoozed && (
            <DropdownMenuItem onClick={() => void clearSnooze(id)}>Un-snooze</DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
