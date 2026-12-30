import { Plus, Search } from 'lucide-react'
import { type JSX, type ReactNode, useEffect, useRef } from 'react'
import { ScreenRefreshMark } from '@/components/ScreenRefreshMark'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Shortcut } from '@/components/ui/kbd'
import { newTaskChordBound, useNewTask } from './new-task'
import { LaneFilter, LaneLine, type WorkLane } from './work-folders'
import { type WorkFilter, WorkSearchField } from './work-search'

/**
 * The sidebar's one row of controls: New task, search, and which tasks are
 * listed. An open search takes New task's place in the same row, so opening it
 * moves nothing below. New task is not gold: gold here means "needs you".
 */
export function SidebarHead({
  filter,
  refreshing,
  lane,
  counts,
  onLane,
  children,
}: {
  filter: WorkFilter
  refreshing: boolean
  lane: WorkLane
  counts: Readonly<Record<WorkLane, number>>
  onLane: (lane: WorkLane) => void
  /** What keeps its place right under the controls, whichever lane is listed. */
  children?: ReactNode
}): JSX.Element {
  // Owned here, not by the button, so the chord answers while search is open.
  const { startNewTask } = useNewTask({ bindChord: true })
  const searchButton = useRef<HTMLButtonElement>(null)
  const { open } = filter
  const returnFocus = useRef(false)
  useEffect(() => {
    if (open || !returnFocus.current) return
    returnFocus.current = false
    searchButton.current?.focus()
  }, [open])
  return (
    <>
      <div className="relative flex flex-none items-center gap-1 px-3 pt-3 pb-2">
        {open ? (
          <WorkSearchField
            filter={filter}
            onClose={() => {
              returnFocus.current = true
              filter.close()
            }}
          />
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              data-testid="new-task-button"
              onClick={() => startNewTask()}
              className="shell-spawn-chip min-w-0 flex-1 justify-start"
            >
              <Plus size={14} aria-hidden="true" className="text-text-dim" />
              New task
              {newTaskChordBound() && (
                <span className="ml-auto" aria-hidden="true" data-testid="new-task-chord">
                  <Shortcut keys="mod+n" />
                </span>
              )}
            </Button>
            <IconButton
              ref={searchButton}
              label="Filter tasks"
              shortcut="mod+f"
              hintSide="bottom"
              size="default"
              className="text-muted-foreground"
              data-testid="work-search-open"
              onClick={filter.openSearch}
            >
              <Search aria-hidden="true" />
            </IconButton>
          </>
        )}
        <LaneFilter lane={lane} counts={counts} onChange={onLane} />
        <span className="pointer-events-none absolute right-0 top-[22px]">
          <ScreenRefreshMark refreshing={refreshing} />
        </span>
      </div>
      {children}
      {lane !== 'open' && (
        <LaneLine lane={lane} count={counts[lane]} onBack={() => onLane('open')} />
      )}
    </>
  )
}

/** Where the overseer's row goes (POD-165). It draws nothing until then, so nothing is reserved. */
export function OverseerRowSlot(): null {
  return null
}
