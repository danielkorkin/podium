/**
 * WHAT A NARROW SESSION HEADER PUTS AWAY (POD-216). Beside an open dock the
 * header has room for the branch, the Chat/CLI switch and the menu; the machine,
 * the account and the rest used to run over them. They are the same controls,
 * one press away, each with its name.
 */

import { Popover } from '@base-ui/react/popover'
import { SlidersHorizontal } from 'lucide-react'
import { type JSX, type ReactNode, useCallback, useState } from 'react'
import { IconButton } from '@/components/ui/icon-button'
import { MENU_HOVER_CARD } from '@/lib/menu-surface'
import { cn } from '@/lib/utils'

/** True while the measured element is narrower than `below` pixels. */
export function useNarrowerThan(below: number): [(el: HTMLElement | null) => void, boolean] {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY)
  const measured = useCallback((el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return
    // A hidden pane measures nothing and keeps the layout it had.
    const measure = (): void => {
      if (el.clientWidth > 0) setWidth(el.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [measured, width < below]
}

export function SessionDetails({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Popover.Root modal={false}>
      <Popover.Trigger
        render={
          <IconButton label="Session details" size="xs" data-testid="session-details">
            <SlidersHorizontal aria-hidden="true" />
          </IconButton>
        }
      />
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="isolate z-(--layer-popover)"
        >
          <Popover.Popup
            aria-label="Session details"
            data-testid="session-details-panel"
            className={cn(
              MENU_HOVER_CARD,
              'flex w-[300px] max-w-[calc(100vw-24px)] flex-col gap-1 outline-none',
            )}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** One named line. Hidden when its control draws nothing (no rule, no mode). */
export function SessionDetail({
  label,
  children,
}: {
  label: string
  children: ReactNode
}): JSX.Element {
  return (
    <div className="flex min-h-7 items-center gap-2 type-secondary has-[>[data-detail]:empty]:hidden">
      <span className="w-[84px] flex-none text-text-dim">{label}</span>
      <span data-detail className="flex min-w-0 flex-1 items-center text-foreground">
        {children}
      </span>
    </div>
  )
}
