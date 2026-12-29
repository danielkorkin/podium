import { observer } from '@podium/client-graph/react'
import { FRAME_GONE, useGuardedFrame } from '@podium/client-graph/react/guarded-frame'
import type { JSX, ReactNode, RefObject } from 'react'
import { Button } from '@/components/ui/button'

/**
 * Around every frame whose page runs scripts: the page cannot read what is typed in Podium
 * (packages/client-graph/src/frame-guard.ts). `load` names what the frame shows.
 */
export const GuardedFrame = observer(function GuardedFrame({
  frame,
  load,
  children,
}: {
  frame: RefObject<HTMLIFrameElement | null>
  load: string
  /** The frame, with this `tabIndex`: Tab does not lead from a field of Podium's into the page. */
  children: (tabIndex: number | undefined) => ReactNode
}): JSX.Element {
  const guard = useGuardedFrame(frame, load)
  if (guard.state === 'taken' || guard.state === 'secret')
    return (
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-card p-6 text-center text-[13px] text-muted-foreground"
        data-testid="frame-gone"
      >
        <p role="status">{FRAME_GONE[guard.state]}</p>
        {guard.state === 'taken' ? (
          <Button variant="outline" size="sm" onClick={guard.show}>
            Show it again
          </Button>
        ) : null}
      </div>
    )
  const covered = guard.state === 'covered'
  return (
    <div key={load} className="relative flex min-h-0 min-w-0 flex-1">
      {children(covered ? -1 : undefined)}
      {covered ? (
        // For the pointer alone. The keyboard leaves the field first, and then nothing covers this.
        <div
          aria-hidden="true"
          className="absolute inset-0"
          data-testid="frame-cover"
          onMouseDown={(event) => {
            event.preventDefault()
            guard.enter()
          }}
        />
      ) : null}
    </div>
  )
})
