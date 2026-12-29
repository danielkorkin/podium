import { useUiValue } from '@podium/client-core/react'
import type { MobxPool } from '@podium/client-graph'
import type { FullDeck } from '@podium/client-graph/mission-full-deck'
import { MissionScreen, missionRootId } from '@podium/client-graph/mission-screen'
import { observer } from '@podium/client-graph/react'
import { LOADING } from '@podium/client-graph/worklist/rollup'
import { PanelLeftOpen } from 'lucide-react'
import {
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
} from 'react'
import { Hint } from '@/components/ui/hint'
import { IconButton } from '@/components/ui/icon-button'
import { FLIGHT_DECK_ANCHOR } from '@/features/worklist/first-send-tip'
import { deckNeedsLabel, deckProgressSentence } from './MissionGauge'
import { openNeed } from './open-need'
import { useWorklistPool, useWorklistPoolProjection } from './store-worklist-pool'

/**
 * THE CLOSED DECK IS A HANDLE: open it, go to who waits, and read how far the
 * mission has got. The red number counts tasks that need you and goes straight
 * to the one that has waited longest; the count under it opens the deck.
 *
 * The bar opens the way a folded column is expected to (POD-2169): a double
 * click anywhere on it, or dragging its right edge out. The drag reports the
 * width the pointer asks for; the shell owns the column and decides on release
 * whether that is far enough to open.
 */

type FoldedBarActions = {
  onExpand: () => void
  /** The width the right-edge drag is asking for, on every pointer move. */
  onDragWidth?: (width: number) => void
  /** The width the drag ended at. */
  onDragEnd?: (width: number) => void
}

/** The Flight Deck's compact state. Folded is one opening of the mission: it
 *  gets its own view model, and reads only its progress and who waits. */
export function FoldedFlightDeckBar(actions: FoldedBarActions): JSX.Element {
  const selectedId = useUiValue('selectedIssueId')
  const pool = useWorklistPool()
  const readRoot = useCallback((pool: MobxPool) => missionRootId(pool, selectedId), [selectedId])
  const rootId = useWorklistPoolProjection(readRoot, LOADING)
  return pool && typeof rootId === 'string' ? (
    <FoldedOpening key={rootId} pool={pool} rootId={rootId} actions={actions} />
  ) : (
    <FoldedBar full={null} actions={actions} />
  )
}

const FoldedOpening = observer(function FoldedOpening({
  pool,
  rootId,
  actions,
}: {
  pool: MobxPool
  rootId: string
  actions: FoldedBarActions
}): JSX.Element {
  const screen = useMemo(() => new MissionScreen(pool, rootId), [pool, rootId])
  useEffect(() => () => screen.close(), [screen])
  const full = screen.ready && screen.full.ready ? screen.full : null
  return <FoldedBar full={full} actions={actions} />
})

const FoldedBar = observer(function FoldedBar({
  full,
  actions: { onExpand, onDragWidth, onDragEnd },
}: {
  full: FullDeck | null
  actions: FoldedBarActions
}): JSX.Element {
  const navigateToSession = useUiValue('navigateToSession')
  const setOpenIssueId = useUiValue('setOpenIssueId')
  // A task with nothing under it has no progress to count.
  const progress = full?.filterable ? full.progress : null
  const sentence = full && progress ? deckProgressSentence(full) : null
  const waiting = full?.needs[0]
  const onEdgePointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const handle = e.currentTarget
    // The bar's left edge stays put; the pointer's distance from it is the width.
    const anchorLeft = handle.parentElement?.getBoundingClientRect().left ?? 0
    let width = handle.parentElement?.getBoundingClientRect().width ?? 0
    handle.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => {
      width = Math.round(ev.clientX - anchorLeft)
      onDragWidth?.(width)
    }
    const up = (): void => {
      handle.removeEventListener('pointermove', move)
      onDragEnd?.(width)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up, { once: true })
    handle.addEventListener('pointercancel', up, { once: true })
  }
  const onEdgeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowRight' && e.key !== 'End') return
    e.preventDefault()
    onExpand()
  }
  return (
    <aside
      className="folded-flight-deck"
      data-flight-deck-mode="folded"
      aria-label="Folded Flight Deck"
      data-tip-anchor={FLIGHT_DECK_ANCHOR}
      onDoubleClick={onExpand}
    >
      <IconButton label="Open flight deck" hintSide="right" onClick={onExpand}>
        <PanelLeftOpen aria-hidden="true" />
      </IconButton>
      {full && waiting && (
        <Hint label={`${deckNeedsLabel(full.needsYouCount)} · go to the longest wait`} side="right">
          <button
            data-pressable
            type="button"
            data-testid="flight-deck-needs-you"
            className="folded-deck-needs"
            aria-label={`${deckNeedsLabel(full.needsYouCount)}. Go to the longest wait`}
            onClick={() => openNeed(waiting, { navigateToSession, setOpenIssueId })}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {full.needsYouCount}
          </button>
        </Hint>
      )}
      {progress && sentence && (
        <button
          data-pressable
          type="button"
          data-testid="flight-deck-gauge"
          className="folded-deck-count"
          aria-label={`Open flight deck · ${sentence}`}
          title={sentence}
          onClick={onExpand}
        >
          {progress.done}/{progress.total}
        </button>
      )}
      {full && (
        <span className="folded-deck-title" aria-hidden="true">
          {full.screen.rootTitle}
        </span>
      )}
      {onDragEnd && (
        // biome-ignore lint/a11y/useSemanticElements: the drag handle is an interactive, keyboard-operable separator
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Drag to open flight deck"
          aria-valuenow={44}
          tabIndex={0}
          data-testid="folded-flight-deck-edge"
          className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize hover:bg-wash-strong active:bg-wash-strong"
          onPointerDown={onEdgePointerDown}
          onKeyDown={onEdgeKeyDown}
        />
      )}
    </aside>
  )
})
