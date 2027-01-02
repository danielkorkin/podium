/**
 * THE BOARD (rebuilt, POD-591).
 *
 * Three things changed, and the first two are the ones you see:
 *
 * 1. THE COLUMNS ARE CARVED, NOT BOXED. Each column used to be a `bg-muted/40`
 *    rounded rectangle floating on the app background — the default Trello
 *    composition, and against DESIGN.md's Carved Rule, which says a resting
 *    surface separates from its neighbour by tone or engraving and never by
 *    lifting. They are now hairline-separated panes whose headers sit on the
 *    shell's `--section-bar-h` datum, so one seam runs across the board at the
 *    same height as every other column header in the app.
 *
 * 2. DRAGGING SHOWS WHERE THE CARD LANDS. Native HTML5 DnD gave no proxy, no
 *    insertion line and no reflow: the card simply teleported, and a 2px yellow
 *    ring — The Signal Rule's one voice — marked the column under the cursor.
 *    The gesture is now pointer-based: the card lifts into a portalled proxy
 *    with the popover shadow (the one elevation tier DESIGN.md licenses, because
 *    it will disappear), the target column takes a neutral wash, and a line
 *    opens at the index the drop will ACTUALLY produce — see `plannedDropIndex`,
 *    which simulates the sort rather than following the cursor.
 *
 * 3. THE COLUMN RETAINS A WINDOW. A full-height spacer keeps native scrolling
 *    and each column's position, while at most 36 ordinary cards remain mounted.
 *    Variable heights are measured, keyboard focus and an active drag source
 *    are pinned through their boundary render, and no trip down a long column
 *    grows the component tree for the rest of the board's lifetime.
 */
import {
  type IssueBoardStage,
  type IssueId,
  type IssueStage,
  isFinished,
} from '@podium/model/browser'
import { ChevronsRightLeft, Plus } from 'lucide-react'
import type {
  JSX,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CardBoundary } from '@/app/CardBoundary'
import type { IssueViewModel } from '@/app/store'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { EmptyState } from '@/components/ui/states'
import { StageGlyph } from '@/lib/issue-glyphs'
import { cn } from '@/lib/utils'
import { CardMovesContext, createCardMoves, useCardMotion } from './board-card-motion'
import type { ColumnChoice } from './board-columns'
import { useBoardColumn, useBoardColumnCount, useBoardDropIndex } from './board-pool-data'
import { BoardIssueCard, IssueCard } from './IssueCard'
import type { BoardFilter } from './issue-board-filter'
import { STAGE_LABELS } from './issue-card'
import type { IssuesDisplay, IssuesOrdering } from './issues-display'
import { dropTargetStage, passedDragThreshold } from './kanban-dnd'
import { useBoundedVirtualList } from './use-bounded-virtual-list'

export interface IssuesKanbanProps {
  columns: { stage: IssueBoardStage; ids: IssueId[] }[]
  filter: BoardFilter
  now?: number
  badges: IssuesDisplay['badges']
  ordering: IssuesOrdering
  showAgentTasks?: boolean
  onOpen: (id: IssueId) => void
  onMoveIssue: (id: IssueId, stage: IssueStage) => void
  onApprove: (id: IssueId) => void
  onCreateIn: (stage: IssueStage) => void
  focusId: string | null
  selected: string[]
  /** Columns drawn as strips; see `foldedColumns`. */
  folded?: ReadonlySet<IssueStage>
  /** Absent while searching: where the matches are decides, not a choice. */
  onFold?: ((stage: IssueStage, choice: ColumnChoice) => void) | undefined
  onToggleSelect: (id: IssueId) => void
  onContextMenu: (id: IssueId, event: ReactMouseEvent) => void
  scrollTops?: Partial<Record<IssueStage, number>>
  onScrollTop?: (stage: IssueStage, top: number) => void
}

/** Live drag, or null. Held by the board so the proxy, the tinted column and the
 *  drop line all read one truth. */
interface DragState {
  issue: IssueViewModel
  /** Pointer offset inside the card when the press started, so the proxy sits
   *  under the finger rather than jumping its corner to it. */
  grab: { x: number; y: number }
  width: number
  over: { stage: IssueStage; index: number } | null
}

type DragPoint = { x: number; y: number }

function sameDropTarget(a: DragState['over'], b: DragState['over']): boolean {
  return a === b || (a?.stage === b?.stage && a?.index === b?.index)
}

const NOOP = (): void => {}
/** `px-3 pt-3` on the column's scroller, which is what card positions count from. */
const COLUMN_GUTTER = 12

export function IssuesKanban(props: IssuesKanbanProps): JSX.Element {
  const now = props.now ?? 0
  const dropIndex = useBoardDropIndex()
  const dropIndexRef = useRef(dropIndex)
  dropIndexRef.current = dropIndex
  const filterRef = useRef(props.filter)
  filterRef.current = props.filter
  const agentsRef = useRef(props.showAgentTasks ?? false)
  agentsRef.current = props.showAgentTasks ?? false

  const [cardMoves] = useState(createCardMoves)
  const [drag, setDrag] = useState<DragState | null>(null)
  const proxyRef = useRef<HTMLDivElement | null>(null)
  const proxyPointRef = useRef<DragPoint>({ x: 0, y: 0 })
  const mountedRef = useRef(true)
  const activeCleanupRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const suppressClickTimerRef = useRef<number | null>(null)
  const orderingRef = useRef(props.ordering)
  orderingRef.current = props.ordering
  const onMoveIssueRef = useRef(props.onMoveIssue)
  onMoveIssueRef.current = props.onMoveIssue

  useEffect(() => {
    // StrictMode rehearses setup → cleanup → setup. Restore the live marker on
    // every setup so the rehearsed cleanup cannot make a real drag's finish()
    // skip its lifecycle state update and strand the portalled proxy.
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      activeCleanupRef.current?.()
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current)
      }
    }
  }, [])

  /** Begin a press. It only becomes a drag once the pointer passes the
   *  threshold, so a plain click still opens the issue. */
  const onDragStart = useCallback(
    (event: ReactPointerEvent, issue: IssueViewModel): void => {
      // Primary button only, and never from a nested control (those stop
      // propagation themselves).
      if (event.button !== 0) return
      activeCleanupRef.current?.()
      const handle = event.currentTarget as HTMLElement
      const pointerId = event.pointerId
      const card = handle.getBoundingClientRect()
      const origin = { x: event.clientX, y: event.clientY }
      const grab = { x: event.clientX - card.left, y: event.clientY - card.top }
      let armed = false
      let finished = false
      let frame: number | null = null
      let latest = origin
      let currentOver: DragState['over'] = null

      /** Capture is taken when the press BECOMES a drag, never on the press
       *  itself. Pointer capture retargets the compatibility mouse events too, so
       *  capturing here would make `click` fire on this wrapper instead of the
       *  card's own <button> — and the button is where `onOpen` lives, so every
       *  plain click on a card silently did nothing (POD-1087). A drag needs the
       *  capture; a click must never pay for it. */
      const capture = (): void => {
        try {
          handle.setPointerCapture(pointerId)
        } catch {
          // A disappearing handle can race pointer capture. Window listeners are
          // still the lifecycle backstop, including in DOM test environments.
        }
      }

      const resolveOver = (x: number, y: number): DragState['over'] => {
        const under = document.elementFromPoint(x, y)
        const column = under?.closest('[data-kanban-column]')
        const stage = dropTargetStage(column?.getAttribute('data-kanban-column') ?? '')
        if (!stage) return null
        return {
          stage,
          index: dropIndexRef.current({
            id: issue.id,
            stage: stage as IssueBoardStage,
            filter: filterRef.current,
            ordering: orderingRef.current,
            showAgentTasks: agentsRef.current,
          }),
        }
      }

      const moveProxy = (point: DragPoint): void => {
        proxyPointRef.current = point
        if (proxyRef.current) {
          proxyRef.current.style.transform = `translate3d(${point.x - grab.x}px, ${point.y - grab.y}px, 0) rotate(-1.2deg) scale(1.02)`
        }
      }

      const publishOver = (over: DragState['over']): void => {
        if (sameDropTarget(currentOver, over)) return
        currentOver = over
        setDrag((value) => {
          if (!value || value.issue.id !== issue.id) return value
          return { ...value, over }
        })
      }

      const hitTest = (): void => {
        frame = null
        publishOver(resolveOver(latest.x, latest.y))
      }

      const requestHitTest = (): void => {
        if (frame === null) frame = window.requestAnimationFrame(hitTest)
      }

      const stopSelection = (selectionEvent: Event): void => selectionEvent.preventDefault()

      function cleanup(): void {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        handle.removeEventListener('lostpointercapture', onLostCapture)
        window.removeEventListener('selectstart', stopSelection)
        if (frame !== null) window.cancelAnimationFrame(frame)
        frame = null
        document.body.style.cursor = ''
        try {
          if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
        } catch {
          // Capture may already have been released by the browser on pointerup.
        }
        if (activeCleanupRef.current === cancelActive) activeCleanupRef.current = null
      }

      function finish(cancelled: boolean, point?: DragPoint): void {
        if (finished) return
        finished = true
        if (armed && point && !cancelled) {
          latest = point
          currentOver = resolveOver(point.x, point.y)
        }
        cleanup()
        if (mountedRef.current) setDrag(null)
        if (!armed || cancelled) return

        // The pointerup-generated click follows this handler. Consume only
        // that click so a successful drag does not also open its card.
        suppressClickRef.current = true
        if (suppressClickTimerRef.current !== null) {
          window.clearTimeout(suppressClickTimerRef.current)
        }
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickRef.current = false
          suppressClickTimerRef.current = null
        }, 0)

        if (currentOver && currentOver.stage !== issue.stage) {
          // The card settles from the hand, not from the column it left.
          cardMoves.leave(issue.id, {
            x: latest.x - grab.x - COLUMN_GUTTER,
            y: latest.y - grab.y - COLUMN_GUTTER,
          })
          onMoveIssueRef.current(issue.id, currentOver.stage)
        }
      }

      function onMove(move: PointerEvent): void {
        if (move.pointerId !== pointerId) return
        if (!armed) {
          if (!passedDragThreshold(move.clientX - origin.x, move.clientY - origin.y)) return
          armed = true
          capture()
          document.body.style.cursor = 'grabbing'
          window.addEventListener('selectstart', stopSelection)
          setDrag({ issue, grab, width: card.width, over: null })
        }
        move.preventDefault()
        latest = { x: move.clientX, y: move.clientY }
        moveProxy(latest)
        requestHitTest()
      }

      function onUp(up: PointerEvent): void {
        if (up.pointerId !== pointerId) return
        finish(false, { x: up.clientX, y: up.clientY })
      }

      function onCancel(cancel: PointerEvent): void {
        if (cancel.pointerId === pointerId) finish(true)
      }

      function onLostCapture(lost: PointerEvent): void {
        if (lost.pointerId === pointerId) finish(true)
      }

      function cancelActive(): void {
        finish(true)
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      handle.addEventListener('lostpointercapture', onLostCapture)
      activeCleanupRef.current = cancelActive
    },
    [cardMoves],
  )

  const selectedIds = useMemo(() => new Set(props.selected), [props.selected])
  const boardRef = useRef<HTMLDivElement | null>(null)
  const onFoldRef = useRef(props.onFold)
  onFoldRef.current = props.onFold
  /** The pressed control goes with the column's old shape, so focus moves to the
   *  one that undoes it. */
  const toggleFold = useCallback((stage: IssueStage, choice: ColumnChoice): void => {
    onFoldRef.current?.(stage, choice)
    window.requestAnimationFrame(() => {
      const column = boardRef.current?.querySelector(`[data-kanban-column="${stage}"]`)
      column?.querySelector<HTMLElement>('[data-column-fold]')?.focus()
      column?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
    })
  }, [])

  return (
    <CardMovesContext value={cardMoves}>
      <div
        ref={boardRef}
        className="flex min-h-0 flex-1 overflow-x-auto"
        data-testid="issues-board"
        onClickCapture={(event) => {
          if (!suppressClickRef.current) return
          event.preventDefault()
          event.stopPropagation()
        }}
      >
        {props.columns.map(({ stage, ids }) =>
          props.folded?.has(stage) ? (
            <FoldedColumn
              key={stage}
              stage={stage}
              ids={ids}
              filter={props.filter}
              ordering={props.ordering}
              showAgentTasks={props.showAgentTasks ?? false}
              over={drag?.over?.stage === stage}
              onFold={props.onFold && toggleFold}
            />
          ) : (
            <IssueColumn
              key={stage}
              stage={stage}
              ids={ids}
              filter={props.filter}
              ordering={props.ordering}
              badges={props.badges}
              showAgentTasks={props.showAgentTasks ?? false}
              now={now}
              drop={drag?.over?.stage === stage ? drag.over : null}
              draggedIssueId={drag?.issue.id ?? null}
              onOpen={props.onOpen}
              onApprove={props.onApprove}
              onCreateIn={props.onCreateIn}
              focusId={props.focusId}
              selectedIds={selectedIds}
              onToggleSelect={props.onToggleSelect}
              onContextMenu={props.onContextMenu}
              onDragStart={onDragStart}
              onFold={props.onFold && toggleFold}
              initialScrollTop={props.scrollTops?.[stage] ?? 0}
              onScrollTop={props.onScrollTop}
            />
          ),
        )}
        {drag && (
          <DragProxy
            drag={drag}
            point={proxyPointRef.current}
            proxyRef={proxyRef}
            badges={props.badges}
            now={now}
          />
        )}
      </div>
    </CardMovesContext>
  )
}

/**
 * The lifted card under the cursor.
 *
 * Portalled to `document.body` so no scrolling or transformed ancestor can clip
 * it, and it is the one thing on the board allowed a drop shadow — The Carved
 * Rule reserves those for surfaces that will disappear, which is exactly what
 * this is. The 1.2° tilt is the only decorative degree in the gesture and it
 * earns its place: it says "held", which a flat copy of the card does not.
 */
function DragProxy({
  drag,
  point,
  proxyRef,
  badges,
  now,
}: {
  drag: DragState
  point: DragPoint
  proxyRef: RefObject<HTMLDivElement | null>
  badges: IssuesDisplay['badges']
  now: number
}): JSX.Element {
  return createPortal(
    <div
      ref={proxyRef}
      className="pointer-events-none fixed top-0 left-0 z-(--layer-toast) opacity-95 will-change-transform"
      style={{
        width: drag.width,
        boxShadow: 'var(--shadow-popover)',
        transform: `translate3d(${point.x - drag.grab.x}px, ${point.y - drag.grab.y}px, 0) rotate(-1.2deg) scale(1.02)`,
      }}
      aria-hidden="true"
    >
      <IssueCard
        id={drag.issue.id}
        poolRollups={false}
        badges={badges}
        focused={false}
        selected={false}
        dragging={false}
        now={now}
        onOpen={NOOP}
        onToggleSelect={NOOP}
        onContextMenu={NOOP}
        onDragStart={NOOP}
      />
    </div>,
    document.body,
  )
}

/** The line that opens where the card will land. */
function DropLine(): JSX.Element {
  return (
    <div
      className="my-px h-0.5 flex-none rounded-full bg-[var(--neutral)]"
      style={{ boxShadow: '0 0 0 3px color-mix(in srgb, var(--neutral) 18%, transparent)' }}
      data-testid="kanban-drop-line"
      aria-hidden="true"
    />
  )
}

/** One name per combination of what the board shows, for as long as it shows it. */
function useListName(...parts: readonly unknown[]): string {
  const last = useRef({ parts, name: 0 })
  if (parts.some((part, index) => part !== last.current.parts[index]))
    last.current = { parts, name: last.current.name + 1 }
  return String(last.current.name)
}

const IssueColumn = memo(function IssueColumn({
  stage,
  ids: suppliedIds,
  filter,
  ordering,
  badges,
  showAgentTasks,
  now,
  drop,
  draggedIssueId,
  onOpen,
  onApprove,
  onCreateIn,
  focusId,
  selectedIds,
  onToggleSelect,
  onContextMenu,
  onDragStart,
  onFold,
  initialScrollTop,
  onScrollTop,
}: {
  stage: IssueBoardStage
  ids: IssueId[]
  filter: BoardFilter
  ordering: IssuesOrdering
  badges: IssuesDisplay['badges']
  showAgentTasks: boolean
  now: number
  drop: DragState['over']
  draggedIssueId: IssueId | null
  onOpen: (id: IssueId) => void
  onApprove: (id: IssueId) => void
  onCreateIn: (stage: IssueStage) => void
  focusId: string | null
  selectedIds: Set<string>
  onToggleSelect: (id: IssueId) => void
  onContextMenu: (id: IssueId, event: ReactMouseEvent) => void
  onDragStart: (event: ReactPointerEvent, issue: IssueViewModel) => void
  onFold: ((stage: IssueStage, choice: ColumnChoice) => void) | undefined
  initialScrollTop: number
  onScrollTop?: (stage: IssueStage, top: number) => void
}): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const restoredRef = useRef(false)
  const setScrollRef = useCallback(
    (node: HTMLDivElement | null): void => {
      scrollRef.current = node
      if (node && !restoredRef.current) {
        restoredRef.current = true
        node.scrollTop = initialScrollTop
      }
    },
    [initialScrollTop],
  )
  const issueIds = useBoardColumn({ stage, filter, ordering, showAgentTasks }, suppliedIds)
  // The column's count over all history: the cards the device holds show at
  // once, the count waits for the stubs or the page (POD-7088).
  const pooled = useBoardColumnCount({ stage, filter, ordering, showAgentTasks })
  // A refused page (POD-7581): the cards the device holds are not the column.
  const unavailable = pooled.unavailable
  const count = pooled.count === undefined ? issueIds.length : pooled.count
  const virtual = useBoundedVirtualList({
    keys: issueIds,
    scrollRef,
    estimateSize: 92,
    gap: 10,
    pinnedKeys: [focusId, draggedIssueId],
  })
  useCardMotion({
    ids: issueIds,
    items: virtual.items,
    list: useListName(filter, ordering, showAgentTasks),
    scroll: scrollRef,
  })

  const label = STAGE_LABELS[stage]
  const over = drop
  const createInStage = useCallback(() => onCreateIn(stage), [onCreateIn, stage])

  return (
    <div
      data-kanban-column={stage}
      data-testid="issue-column"
      className={cn(
        // Narrow enough that Planning, In Progress and Review sit side by side
        // in an 1100px window, never so wide that a title becomes a long line.
        'group/col flex min-w-[216px] max-w-[380px] flex-1 basis-0 flex-col border-border/55 border-r transition-colors',
        over && 'surface-mix-5',
      )}
    >
      <div
        className={cn(
          // `select-none`: the header is chrome, and chrome does not select —
          // a double-click near a column title must not leave "In Progress"
          // highlighted in a native window.
          // px-3 is not a spacing preference: it is the card gutter below. The
          // stage glyph and the `+` sit on the exact edges the cards do, so one
          // left edge and one right edge run the whole height of the column.
          'flex h-(--section-bar-h) flex-none select-none items-center gap-2 border-hairline-bar border-b bg-bar px-3 transition-colors',
          over && 'surface-mix-9',
        )}
      >
        <StageGlyph stage={stage} size={13} />
        <h3 className="truncate font-semibold type-secondary text-foreground">{label}</h3>
        <span className="font-mono text-[11px] text-text-dim tabular-nums">
          {count === 'loading' ? (unavailable ? '–' : '…') : count}
        </span>
        <span className="ml-auto flex items-center">
          {onFold && (
            <IconButton
              label={`Fold ${label}`}
              size="xs"
              data-column-fold
              className="opacity-0 focus-visible:opacity-100 group-hover/col:opacity-100"
              onClick={() => onFold(stage, 'folded')}
            >
              <ChevronsRightLeft aria-hidden="true" />
            </IconButton>
          )}
          {!isFinished({ stage }) && (
            <IconButton label={`New task in ${label}`} size="xs" onClick={createInStage}>
              <Plus aria-hidden="true" />
            </IconButton>
          )}
        </span>
      </div>

      {/* `scroll-none`, not a stable scrollbar gutter: the gutter is reserved
          INSIDE the padding box, so every card sat 12px from the left edge of
          its column and 28px from the right — a 16px lean that no amount of
          card polish can correct. The sidebar's work list, the app's other tall
          column of rows, already scrolls without a bar; the column keeps its
          own "N more" foot as the depth cue. The 15px it gives back goes to the
          cards, which is why titles now fit on one line more often. The spacer
          preserves native scroll range while its absolute children stay bounded. */}
      <div
        ref={setScrollRef}
        className="scroll-none min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6"
        data-testid="column-scroll"
        onScroll={(event) => onScrollTop?.(stage, event.currentTarget.scrollTop)}
      >
        {unavailable && !over ? (
          <p className="pt-1 pb-4 type-secondary text-text-dim" data-testid="column-unavailable">
            Not available
          </p>
        ) : issueIds.length === 0 && !over ? (
          <EmptyColumn label={label} onCreate={createInStage} />
        ) : (
          <ul
            className="relative m-0 list-none p-0"
            style={{ height: virtual.totalSize }}
            aria-label={`${label} tasks`}
          >
            {virtual.items.map((item) => {
              const id = issueIds[item.index]!
              return (
                <li
                  key={id}
                  ref={virtual.measureRef(id)}
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${item.start}px)` }}
                  aria-posinset={item.index + 1}
                  aria-setsize={issueIds.length}
                  data-virtual-index={item.index}
                >
                  <CardBoundary resetKey={id} label="issue card">
                    <BoardIssueCard
                      id={id}
                      badges={badges}
                      showAgentTasks={showAgentTasks}
                      focusId={focusId}
                      selectedIds={selectedIds}
                      dragging={draggedIssueId === id}
                      now={now}
                      onOpen={onOpen}
                      {...(stage === 'proposed' ? { onApprove } : {})}
                      onToggleSelect={onToggleSelect}
                      onContextMenu={onContextMenu}
                      onDragStart={onDragStart}
                    />
                  </CardBoundary>
                </li>
              )
            })}
            {over && (
              <li
                className="pointer-events-none absolute inset-x-0 top-0 z-10"
                style={{ transform: `translateY(${virtual.offsetForIndex(over.index)}px)` }}
                aria-hidden="true"
              >
                <DropLine />
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  )
})

/** A column waiting as a strip: its name and count, one press from open. It is
 *  still where a dragged card can land. */
const FoldedColumn = memo(function FoldedColumn({
  stage,
  ids,
  filter,
  ordering,
  showAgentTasks,
  over,
  onFold,
}: {
  stage: IssueBoardStage
  ids: IssueId[]
  filter: BoardFilter
  ordering: IssuesOrdering
  showAgentTasks: boolean
  over: boolean
  onFold: ((stage: IssueStage, choice: ColumnChoice) => void) | undefined
}): JSX.Element {
  const pooled = useBoardColumnCount({ stage, filter, ordering, showAgentTasks })
  const count = pooled.count === undefined ? ids.length : pooled.count
  const label = STAGE_LABELS[stage]
  const shown = count === 'loading' ? (pooled.unavailable ? '–' : '…') : count
  return (
    <div
      data-kanban-column={stage}
      data-testid="issue-column-folded"
      className={cn(
        'flex w-10 flex-none flex-col border-border/55 border-r transition-colors',
        over && 'surface-mix-9',
      )}
    >
      <button
        type="button"
        data-pressable
        data-column-fold
        disabled={!onFold}
        aria-expanded={false}
        aria-label={`Open ${label}${typeof count === 'number' ? `, ${count} ${count === 1 ? 'task' : 'tasks'}` : ''}`}
        className="flex min-h-0 flex-1 cursor-pointer select-none flex-col items-center text-muted-foreground transition-colors enabled:hover:bg-wash enabled:hover:text-foreground disabled:cursor-default"
        onClick={() => onFold?.(stage, 'open')}
      >
        <span className="flex h-(--section-bar-h) w-full flex-none items-center justify-center border-hairline-bar border-b bg-bar">
          <StageGlyph stage={stage} size={13} />
        </span>
        <span className="flex items-center gap-2 pt-3 [writing-mode:vertical-rl]">
          <span className="font-medium type-secondary">{label}</span>
          <span className="font-mono type-micro text-text-dim tabular-nums">{shown}</span>
        </span>
      </button>
    </div>
  )
})

/** Opened by hand with nothing in it: say so, and offer the way to fill it. */
function EmptyColumn({ label, onCreate }: { label: string; onCreate: () => void }): JSX.Element {
  return (
    <EmptyState
      size="sm"
      title={`Nothing in ${label}`}
      action={
        <Button type="button" variant="outline" size="xs" onClick={onCreate}>
          <Plus aria-hidden="true" />
          New task
        </Button>
      }
    />
  )
}
