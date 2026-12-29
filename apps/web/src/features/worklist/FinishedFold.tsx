import type { MobxPool } from '@podium/client-graph'
import { observer } from '@podium/client-graph/react'
import { worklistView } from '@podium/client-graph/worklist/view-model'
import { ChevronRight } from 'lucide-react'
import { type JSX, type ReactNode, useId } from 'react'
import { UnreadDot } from '@/components/UnreadMark'
import { cn } from '@/lib/utils'
import { FoldPanel } from './work-folds'

/** A project's finished tasks as one line at its end, opened on request. */
export const FinishedFold = observer(function FinishedFold({
  pool,
  ids,
  open,
  onToggle,
  children,
}: {
  pool: MobxPool
  ids: readonly string[]
  open: boolean
  onToggle: () => void
  children: ReactNode
}): JSX.Element {
  const panel = useId()
  const unread = ids.some((id) => worklistView(pool).knownRow(id)?.visibleUnread)
  return (
    <div data-testid="finished-fold">
      <button
        type="button"
        data-pressable
        data-testid="finished-fold-toggle"
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        onClick={onToggle}
        className="mx-2 flex h-7 items-center gap-1.5 rounded-md pr-2 pl-[22px] type-secondary text-muted-foreground hover:bg-(--work-row-hover-bg) hover:text-foreground"
      >
        <ChevronRight
          size={12}
          aria-hidden="true"
          className={cn(
            '-ml-[18px] text-text-dim transition-transform duration-(--motion-fold) ease-(--motion-ease-fold)',
            open && 'rotate-90',
          )}
        />
        {ids.length} finished
        {unread && !open && (
          <>
            <UnreadDot />
            <span className="sr-only">with something new</span>
          </>
        )}
      </button>
      <FoldPanel open={open} rowCount={ids.length} id={panel} testId="finished-fold-rows">
        {children}
      </FoldPanel>
    </div>
  )
})
