import { useCommands, useRequestClient, useUiValue } from '@podium/client-core/react'
import {
  activeFilterCount,
  assigneeFacet,
  DEFAULT_ISSUES_FILTERS,
} from '@podium/client-core/values'
import { issueWrites } from '@podium/commands/issues-synced'
import {
  asUserId,
  type IssueId,
  type IssueStage,
  issueStatusValue,
  parseIssueStatusValue,
} from '@podium/model/browser'
import { Plus, Rows3, SquareKanban, X } from 'lucide-react'
import type { JSX, FocusEvent as ReactFocusEvent, MouseEvent as ReactMouseEvent } from 'react'
import {
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import type { IssueViewModel } from '@/app/store'
import { ToolbarSlot } from '@/app/ToolbarSlot'
import type { Trpc } from '@/app/trpc'
import { ScreenRefreshMark } from '@/components/ScreenRefreshMark'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type Segment, SegmentedControl } from '@/components/ui/segmented'
import { EmptyState } from '@/components/ui/states'
import { useNewTask } from '@/features/worklist/new-task'
import { useNewTaskOverlayOpen } from '@/features/worklist/new-task-overlay'
import { throughRestarts } from '@/lib/chunk-recovery'
import { useConfirm } from '@/lib/hooks/use-confirm'
import { useIsMobile } from '@/lib/hooks/use-is-mobile'
import { lazy } from '@/lib/lazy-surface'
import { useMemberRoster } from '@/lib/member-roster'
import { usePersistedUiState } from '@/lib/use-persisted-ui-state'
import { BoardShortcutSheet } from './BoardShortcutSheet'
import {
  boardIsEmpty,
  type ColumnChoice,
  foldedColumns,
  isSearchingBoard,
  openColumnIds,
} from './board-columns'
import {
  EMPTY_BOARD,
  useBoardBase,
  useBoardCatalog,
  useBoardCounts,
  useBoardData,
  useBoardMenu,
  useBoardOpenIds,
  useBoardRefreshing,
} from './board-pool-data'
import { useBoardAddressed, useBoardCloseGuard, useBoardIssueReader } from './board-pool-row'
import { boardKeyAction } from './board-shortcuts'
import { IssueListView } from './IssueListView'
import {
  AnchoredIssueMenu,
  BulkBar,
  DisplayMenu,
  FilterMenu,
  type PropMenuKind,
} from './IssuesFilters'
import { IssuesKanban } from './IssuesKanban'
import { type BoardFilter, clearChip } from './issue-board-filter'
import { contextMenuTargets } from './issue-context-menu'
import { IssueBulkCloseDialog, type IssueCloseReason } from './issue-lifecycle'
import {
  DISPLAY_KEY,
  type IssuesDisplay,
  type IssuesLayout,
  readIssuesDisplay,
  writeIssuesDisplay,
} from './issues-display'
import { useIssuesFilters, useMemberScope } from './issues-filters-state'
import {
  type IssuesKeyAction,
  type IssuesKeyState,
  type IssuesNav,
  issuesKeyReduce,
} from './issues-keys'
import type { IssuesDisplayPatch } from './issues-view-model'
import { PoolIssuePage } from './pool-issue-page'
import { useCloseTask } from './use-close-task'
import { useLabelPool } from './use-label-pool'

const IssueContextMenu = lazy(() =>
  throughRestarts(() => import('./IssueContextMenu')).then((module) => ({
    default: module.IssueContextMenu,
  })),
)

const LAYOUT_OPTIONS: Segment<IssuesLayout>[] = [
  { value: 'board', label: 'Board', icon: <SquareKanban size={14} aria-hidden="true" /> },
  { value: 'list', label: 'List', icon: <Rows3 size={14} aria-hidden="true" /> },
]

const ResponsiveIssueList = memo(IssueListView)
const ResponsiveIssuesKanban = memo(IssuesKanban)

/** The card or list row an element belongs to: the card's own button, or a
 *  control drawn over it, such as its checkbox. */
function cardAt(element: Element | null): HTMLElement | null {
  return (
    element?.closest<HTMLElement>('[data-issue-id]') ??
    element?.closest('li')?.querySelector<HTMLElement>('[data-issue-id]') ??
    null
  )
}

/**
 * Issues is a composer, not a second view-model. The published issue projection
 * enters as ID lists. Visible cards, addressed actions and the open detail
 * keep their own readers; selection never changes the layout key.
 */
/** An element's width, known before the first paint; 0 while there is none. */
function useWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!element) return
    setWidth(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return width
}

export function IssuesView(): JSX.Element {
  const base = useBoardBase()
  const { openIssueId } = base
  const setOpenIssueId = useUiValue('setOpenIssueId')
  const trpc = useRequestClient<Trpc>()
  // The board's own writes ride the outbox-as-overlay too (POD-781) — the same
  // store actions the right-click menu uses, so a stage move made from a card
  // and one made from the menu paint identically.
  const updateIssue = useCommands<Trpc>().issues.update
  const setIssueLabels = useCommands<Trpc>().issues.setLabels
  const deleteIssue = useCommands<Trpc>().issues.delete
  const closeIssue = useCloseTask()
  const isMobile = useIsMobile()
  // Display options are per-user REPLICATED, so they are subscribed rather than
  // seeded — a `useState` initializer reads the key before the replica has the
  // row and the board is stuck on the defaults for the session (POD-540).
  const [display, setDisplay] = usePersistedUiState<IssuesDisplay>(
    DISPLAY_KEY,
    readIssuesDisplay,
    writeIssuesDisplay,
  )
  const [filter, setFilter] = useState<BoardFilter>({})
  // One New task box for the whole app. It opens over this view, which keeps its
  // search, filters and scroll while it is hidden underneath.
  const { startNewTask } = useNewTask()
  const newTaskOpen = useNewTaskOverlayOpen()
  // Showing one project, a new task is for that project: anywhere else it would
  // land out of sight.
  const shownProject = filter.projectPaths?.length === 1 ? filter.projectPaths[0] : undefined
  const newTask = (stage?: IssueStage): void => startNewTask(shownProject, stage)
  const newTaskRef = useRef(newTask)
  newTaskRef.current = newTask
  // Assigned to and Show agent tasks are the member's own saved filters
  // (POD-6294); the other facets belong to this screen. The Tasks view owns the
  // roster's demand while shown; on a one-member instance it stays unshared and
  // Assigned to narrows nothing.
  const roster = useMemberRoster(true)
  const scope = useMemberScope()
  const [savedFilters, setSavedFilters] = useIssuesFilters()
  const showAgentTasks = savedFilters.showAgentTasks
  const assignee = assigneeFacet(savedFilters.assignedTo, scope)
  const filterCount = activeFilterCount(filter, savedFilters, scope.shared)
  const [error, setError] = useState('')
  const [keyState, setKeyState] = useState<IssuesKeyState>({ focusId: null, selected: [] })
  const [propMenu, setPropMenu] = useState<{ kind: PropMenuKind; id: string } | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{
    ids: string[]
    anchor: { x: number; y: number }
  } | null>(null)
  // The batch close guard (POD-1126). Holds the selection it was asked for, not
  // just the reason: the board keeps repainting underneath the dialog.
  const [bulkClose, setBulkClose] = useState<{ ids: IssueId[]; reason: IssueCloseReason } | null>(
    null,
  )
  const [bulkClosing, setBulkClosing] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const issueScrollPositions = useRef<{
    list: number
    columns: Partial<Record<IssueStage, number>>
  }>({ list: 0, columns: {} })
  const rememberListScroll = useCallback((top: number): void => {
    issueScrollPositions.current.list = top
  }, [])
  const rememberColumnScroll = useCallback((stage: IssueStage, top: number): void => {
    issueScrollPositions.current.columns[stage] = top
  }, [])

  const updateDisplay = (patch: IssuesDisplayPatch): void => {
    setDisplay({ ...display, ...patch, badges: { ...display.badges, ...(patch.badges ?? {}) } })
  }
  const toggleExpand = useCallback(
    (id: IssueId): void =>
      setExpanded((current) => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    [],
  )

  // Free-text changes are urgent for the controlled field and deferred for the
  // 674-row board model. Primitive dependencies keep this object stable during
  // the urgent render, so the derivation and memoized result tree both bail out.
  const deferredText = useDeferredValue(filter.text)
  const { priority, projectPaths, status, stage, archived, deleted } = filter
  const deferredFilter = useMemo<BoardFilter>(
    () => ({
      ...(deferredText !== undefined ? { text: deferredText } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(projectPaths !== undefined ? { projectPaths } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(stage !== undefined ? { stage } : {}),
      ...(archived !== undefined ? { archived } : {}),
      ...(deleted !== undefined ? { deleted } : {}),
      ...(assignee !== undefined ? { assignee } : {}),
    }),
    [deferredText, priority, projectPaths, status, stage, archived, deleted, assignee],
  )

  const options = useMemo(
    () => ({
      display: { layout: display.layout, ordering: display.ordering, showAgentTasks },
      filter: deferredFilter,
      expanded: [...expanded],
      isMobile,
    }),
    [display.layout, display.ordering, showAgentTasks, deferredFilter, expanded, isMobile],
  )
  const { view } = useBoardData(options)
  const refreshing = useBoardRefreshing(options)
  const catalog = useBoardCatalog(filterMenuOpen, showAgentTasks)
  const labelPool = useLabelPool(propMenu?.kind === 'l', () => trpc.issues.labelList.query({}))
  const menuInputs = useBoardMenu(ctxMenu?.ids, showAgentTasks)
  const addressedIds = useMemo(
    () => [
      ...new Set([
        ...keyState.selected,
        ...(ctxMenu?.ids ?? []),
        ...(bulkClose?.ids ?? []),
        ...(propMenu ? [propMenu.id] : []),
      ]),
    ],
    [keyState.selected, ctxMenu, bulkClose, propMenu],
  )
  const issues = useBoardAddressed(addressedIds)
  const readIssue = useBoardIssueReader()
  const orderedIdsForOpen = useBoardOpenIds(options, openIssueId)
  const needsCloseGuard = useBoardCloseGuard([])

  const runMut = useCallback((promise: Promise<unknown>): void => {
    setError('')
    promise.catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))
  }, [])
  const approveIssue = useCallback(
    (id: IssueId): void => runMut(issueWrites(trpc).promote.mutate({ id })),
    [runMut, trpc],
  )
  const createInStage = useCallback((stage: IssueStage): void => newTaskRef.current(stage), [])
  // `approve & start` and `archive` left this file with the card's three-button
  // bar (POD-591). They are not lost: both are on the right-click menu, which
  // acts on a selection rather than on one card, and that is where a decision
  // taken over 140 proposals belongs. The card keeps Approve alone.

  // The picker hands back an active member's id (POD-6294); the contract's
  // patch is branded, and the brand is a compile-time claim about which string
  // this is.
  const setAssignee = (id: IssueId, assignee: string): void =>
    runMut(updateIssue(id, { assignee: asUserId(assignee) }))
  const setPriority = (id: IssueId, priority: number): void => runMut(updateIssue(id, { priority }))
  const toggleLabel = (issue: IssueViewModel, label: string): void => {
    const labels = issue.labels.includes(label)
      ? issue.labels.filter((candidate) => candidate !== label)
      : [...issue.labels, label]
    runMut(setIssueLabels(issue.id, labels))
  }

  const selectedIds = useMemo(
    () => keyState.selected.filter((id) => view.presentIds.has(id)),
    [keyState.selected, view.presentIds],
  )
  const focusId = keyState.focusId
  const boardCounts = useBoardCounts(
    { filter: deferredFilter, ordering: display.ordering, showAgentTasks },
    view.orderedByStage,
  )
  const searching = isSearchingBoard(deferredFilter)
  const [sectionEl, setSectionEl] = useState<HTMLElement | null>(null)
  const boardWidth = useWidth(sectionEl)
  const folded = useMemo(
    () => foldedColumns(boardCounts, display.columns, searching, boardWidth),
    [boardCounts, display.columns, searching, boardWidth],
  )
  const displayRef = useRef(display)
  displayRef.current = display
  const foldColumn = useCallback(
    (stage: IssueStage, choice: ColumnChoice): void => {
      const current = displayRef.current
      setDisplay({ ...current, columns: { ...current.columns, [stage]: choice } })
    },
    [setDisplay],
  )
  const nav = useMemo<IssuesNav>(
    () =>
      view.nav.kind === 'columns'
        ? { kind: 'columns', columns: openColumnIds(view.orderedByStage, folded) }
        : view.nav,
    [view.nav, view.orderedByStage, folded],
  )
  const navRef = useRef(nav)
  navRef.current = nav
  // Said only when it is known: a board still loading is not an empty one.
  const empty =
    view !== EMPTY_BOARD.view &&
    (view.layout === 'list'
      ? view.rowGroups.every((group) => group.rows.length === 0)
      : boardIsEmpty(boardCounts))
  const focusRef = useRef(focusId)
  focusRef.current = focusId
  const dispatchKey = useCallback((action: IssuesKeyAction): void => {
    setKeyState((state) => issuesKeyReduce(state, action, navRef.current))
  }, [])
  // ONE CURSOR (POD-263): the card with keyboard focus is the card the keys act
  // on. Focus from a pointer press waits for the next key instead, because the
  // cursor scrolls its card into view and would move it from under the press.
  const pressedCardRef = useRef<HTMLElement | null>(null)
  const moveCursor = useCallback((id: IssueId): void => {
    setKeyState((state) => (state.focusId === id ? state : { ...state, focusId: id }))
  }, [])
  const onCardFocus = useCallback(
    (event: ReactFocusEvent): void => {
      const card = cardAt(event.target)
      const byKeyboard = event.target.matches(':focus-visible')
      pressedCardRef.current = byKeyboard ? null : card
      if (card && byKeyboard) moveCursor(card.dataset.issueId as IssueId)
    },
    [moveCursor],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (openIssueId || newTaskOpen || event.metaKey || event.ctrlKey || event.altKey) return
      const element = document.activeElement as HTMLElement | null
      if (
        element &&
        (element.tagName === 'INPUT' ||
          element.tagName === 'TEXTAREA' ||
          element.tagName === 'SELECT' ||
          element.isContentEditable)
      )
        return
      // The Enter that picked from a menu has closed that menu by the time it gets here.
      if (event.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [role="menu"]')) return
      // Enter on a focused button presses that button: Undo on a toast, a menu in the
      // bar. A card is a button too, but there Enter belongs to the board's cursor.
      const control = element?.closest('button, a[href]')
      if (event.key === 'Enter' && control && !control.hasAttribute('data-issue-id')) return
      // Bindings come from `board-shortcuts.ts`, which the `?` sheet also reads
      // (POD-591) — so a key the board answers is a key the sheet lists, by
      // construction rather than by two people remembering.
      const bound = boardKeyAction(event.key)
      if (!bound) return
      const pressed = pressedCardRef.current
      pressedCardRef.current = null
      if (pressed && pressed === cardAt(element))
        flushSync(() => moveCursor(pressed.dataset.issueId as IssueId))
      switch (bound.kind) {
        case 'nav':
          // Escape is the one binding that must NOT preventDefault: it is also
          // how the browser leaves full screen and how a native wrapper cancels.
          if (event.key !== 'Escape') event.preventDefault()
          if (bound.action.kind === 'toggleSelect') {
            if (focusRef.current) dispatchKey(bound.action)
            return
          }
          // The keys move focus with the cursor, and clearing one clears both.
          flushSync(() => dispatchKey(bound.action))
          if (focusRef.current)
            document
              .querySelector<HTMLElement>(`[data-issue-id="${focusRef.current}"]`)
              ?.focus({ preventScroll: true })
          else if (cardAt(element)) element?.blur()
          return
        case 'create':
          event.preventDefault()
          newTaskRef.current()
          return
        case 'open':
          if (!focusRef.current) return
          event.preventDefault()
          setOpenIssueId(focusRef.current)
          return
        case 'property':
          if (!focusRef.current) return
          event.preventDefault()
          setPropMenu({ kind: event.key as PropMenuKind, id: focusRef.current })
          document
            .querySelector(`[data-issue-id="${focusRef.current}"]`)
            ?.scrollIntoView({ block: 'nearest' })
          return
        case 'help':
          event.preventDefault()
          setShowShortcuts(true)
          return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dispatchKey, moveCursor, newTaskOpen, openIssueId, setOpenIssueId])

  useEffect(() => {
    if (!focusId) return
    const frame = requestAnimationFrame(() =>
      document.querySelector(`[data-issue-id="${focusId}"]`)?.scrollIntoView({ block: 'nearest' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [focusId])

  const toggleSelectId = useCallback((id: IssueId): void => {
    setKeyState((state) =>
      issuesKeyReduce({ ...state, focusId: id }, { kind: 'toggleSelect' }, navRef.current),
    )
  }, [])
  const contextStateRef = useRef({ keyState, selectedIds })
  contextStateRef.current = { keyState, selectedIds }
  const onIssueContextMenu = useCallback((id: IssueId, event: ReactMouseEvent): void => {
    event.preventDefault()
    const current = contextStateRef.current
    const next = contextMenuTargets(
      { focusId: current.keyState.focusId, selected: current.selectedIds },
      id,
    )
    setKeyState(next.keyState)
    setCtxMenu({ ids: next.targetIds, anchor: { x: event.clientX, y: event.clientY } })
  }, [])
  // Bulk status (POD-1074): the lane arm patches the stage, the terminal arm
  // CLOSES with its reason. Marking a batch Done is an ordinary thing to want —
  // it just has to record that the ending was `done` rather than dropping the
  // rows on the done lane with no reason at all, which is what the old bare
  // stage patch did.
  //
  // The terminal arm goes through the guard (POD-1126), like every other close
  // in the app: a lane move is reversible by dragging the card back, an ending
  // retires standing offers and leaves attributed work behind. The selection is
  // captured with the reason — `selectedIds` can move while the dialog stands.
  const bulkStatus = (value: string): void => {
    const intent = parseIssueStatusValue(value)
    if (!intent) return
    if (intent.kind === 'close') {
      // A selection of ONE is handed to the single-issue dialog by
      // `IssueBulkCloseDialog`, so it follows the single-issue rule (POD-1278):
      // the guard is raised only when it has something to name. A real batch
      // still gets its dialog — its headline carries a count of what is about to
      // close, which is a fact the bar has not otherwise shown.
      const only = selectedIds.length === 1 ? readIssue(selectedIds[0]!) : undefined
      if (only && !needsCloseGuard(only)) {
        runMut(closeIssue(only.id, intent.reason))
        return
      }
      setBulkClose({ ids: selectedIds, reason: intent.reason })
      return
    }
    runMut(Promise.all(selectedIds.map((id) => updateIssue(id, { stage: intent.stage }))))
  }
  /**
   * ONE ROW's status, picked from its glyph (POD-1271). Same two arms as
   * `bulkStatus` — a lane move is a stage patch, an ending goes through the
   * close guard — and deliberately through the SAME pending-close state rather
   * than a second dialog of its own: `IssueBulkCloseDialog` hands a selection of
   * one straight to the single-issue guard, which is the dialog this row wants
   * anyway. A row picked from is not a row selected, so nothing here touches the
   * selection — and the guard follows POD-1278's rule: it is raised only when it
   * has something to name.
   */
  const rowStatus = useCallback(
    (id: IssueId, value: string): void => {
      const intent = parseIssueStatusValue(value)
      if (!intent) return
      if (intent.kind === 'close') {
        const target = readIssue(id)
        if (target && !needsCloseGuard(target)) {
          runMut(closeIssue(id, intent.reason))
          return
        }
        setBulkClose({ ids: [id], reason: intent.reason })
        return
      }
      runMut(updateIssue(id, { stage: intent.stage }))
    },
    [closeIssue, readIssue, needsCloseGuard, runMut, updateIssue],
  )
  // A dropped card and the `s` key end a task the same way as every other pick: the
  // card stays in its column until the close is certain, and Undo is offered.
  const moveIssue = useCallback(
    (id: IssueId, stage: IssueStage): void => rowStatus(id, issueStatusValue(stage)),
    [rowStatus],
  )
  const bulkCloseTargets = useMemo(
    () =>
      bulkClose
        ? bulkClose.ids
            .map((id) => issues.find((issue) => issue.id === id))
            .filter((issue): issue is IssueViewModel => issue !== undefined)
        : [],
    [bulkClose, issues],
  )
  const confirmBulkClose = (reason: IssueCloseReason): void => {
    setBulkClosing(true)
    runMut(
      closeIssue(
        bulkCloseTargets.map((issue) => issue.id),
        reason,
      ).finally(() => {
        setBulkClosing(false)
        setBulkClose(null)
      }),
    )
  }
  const bulkPriority = (priority: number): void =>
    runMut(Promise.all(selectedIds.map((id) => updateIssue(id, { priority }))))
  const confirm = useConfirm()
  const bulkDelete = async (): Promise<void> => {
    if (selectedIds.length === 0) return
    const targets = issues.filter((issue) => selectedIds.includes(issue.id))
    const sessions = new Set(targets.flatMap((issue) => issue.memberSessionIds)).size
    // A count the device does not hold is never stated (POD-7581).
    const unknown = targets.some((issue) => issue.sessionsUnknown === true)
    const sessionText = unknown
      ? 'their sessions'
      : `${sessions} session${sessions === 1 ? '' : 's'}`
    const ok = await confirm({
      title: `Delete ${targets.length} task${targets.length > 1 ? 's' : ''}?`,
      description:
        sessions === 0 && !unknown
          ? 'They can be restored.'
          : `This also deletes ${sessionText}. Tasks and sessions can be restored; running processes will be stopped.`,
      confirmLabel: 'Delete',
    })
    if (!ok) return
    runMut(Promise.all(selectedIds.map((id) => deleteIssue(id))))
    setKeyState((state) => ({ ...state, selected: [] }))
  }

  if (openIssueId) {
    return (
      <PoolIssuePage
        issueId={openIssueId}
        orderedIds={orderedIdsForOpen}
        onBack={() => setOpenIssueId(null)}
        onNavigate={setOpenIssueId}
      />
    )
  }

  return (
    <section
      ref={setSectionEl}
      className="flex min-w-0 flex-1 flex-col overflow-hidden"
      aria-label="Tasks"
      onFocusCapture={onCardFocus}
    >
      {/* Tasks' controls live in the command bar's dynamic centre (POD-365).
          They pass the slot's test — their scope is the whole mode and no column
          owns them — and before this they paid for that with two full-bleed bars
          and an H1 restating the mode tab. The board keeps the vertical budget. */}
      {!newTaskOpen && (
        <ToolbarSlot>
          <div className="topbar-tools" data-testid="tasks-toolbar">
            <ScreenRefreshMark refreshing={refreshing} />
            <Input
              value={filter.text ?? ''}
              onChange={(event) => setFilter({ ...filter, text: event.target.value || undefined })}
              placeholder="Search title or ID"
              aria-label="Search tasks"
              // Wide enough to read its own placeholder at every desktop width.
              className="h-7 min-w-[180px] flex-[0_1_240px] type-secondary"
            />
            <FilterMenu
              filter={filter}
              onChange={setFilter}
              assignedTo={savedFilters.assignedTo}
              onAssignedTo={(assignedTo) => setSavedFilters({ assignedTo, showAgentTasks })}
              showAgentTasks={showAgentTasks}
              onShowAgentTasks={(show) =>
                setSavedFilters({ assignedTo: savedFilters.assignedTo, showAgentTasks: show })
              }
              roster={roster}
              count={filterCount}
              projectPaths={catalog.projectPaths}
              onOpenChange={setFilterMenuOpen}
              onReset={() => {
                setFilter(filter.text !== undefined ? { text: filter.text } : {})
                setSavedFilters({ ...DEFAULT_ISSUES_FILTERS })
              }}
            />
            <DisplayMenu display={display} onChange={updateDisplay} />
            {!isMobile && (
              <SegmentedControl
                label="Layout"
                size="sm"
                iconOnly
                value={display.layout}
                onValueChange={(layout) => updateDisplay({ layout })}
                options={LAYOUT_OPTIONS}
                className="flex-none flex-nowrap"
              />
            )}
          </div>
        </ToolbarSlot>
      )}
      {/* Active filters, and ONLY when some are set — a strip that appears with
          the state it describes is not permanent chrome. */}
      {view.chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-hairline-bar border-b px-3 py-1.5">
          <span className="type-secondary text-muted-foreground">Showing</span>
          {view.chips.map((chip) => (
            <button
              data-pressable
              key={chip.key}
              type="button"
              className="inline-flex h-6 max-w-64 items-center gap-1 rounded-md border border-border bg-muted/50 px-2 type-secondary text-foreground hover:bg-wash"
              onClick={() => setFilter(clearChip(filter, chip.key))}
              aria-label={`Remove filter ${chip.label}`}
            >
              <span className="truncate">{chip.label}</span>
              <X size={12} aria-hidden="true" className="flex-none text-text-dim" />
            </button>
          ))}
        </div>
      )}
      {empty ? (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          {searching || filter.projectPaths ? (
            <EmptyState
              title="No tasks match"
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => setFilter({})}>
                  Clear search and filters
                </Button>
              }
            >
              Try another word, or look at every task again.
            </EmptyState>
          ) : (
            <EmptyState
              title={assignee === undefined ? 'No tasks yet' : 'No tasks assigned here'}
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => newTask()}>
                  <Plus aria-hidden="true" />
                  New task
                </Button>
              }
            >
              Tasks you and your agents create show up here, from proposed to done.
            </EmptyState>
          )}
        </div>
      ) : view.layout === 'list' ? (
        <ResponsiveIssueList
          groups={view.rowGroups}
          display={display}
          onOpen={setOpenIssueId}
          onCreateIn={createInStage}
          focusId={focusId}
          selected={selectedIds}
          onToggleSelect={toggleSelectId}
          onToggleExpand={toggleExpand}
          onContextMenu={onIssueContextMenu}
          onStatusPick={rowStatus}
          initialScrollTop={issueScrollPositions.current.list}
          onScrollTop={rememberListScroll}
        />
      ) : (
        <ResponsiveIssuesKanban
          columns={view.orderedByStage}
          filter={deferredFilter}
          badges={display.badges}
          ordering={display.ordering}
          showAgentTasks={showAgentTasks}
          onOpen={setOpenIssueId}
          onMoveIssue={moveIssue}
          onApprove={approveIssue}
          onCreateIn={createInStage}
          focusId={focusId}
          selected={selectedIds}
          onToggleSelect={toggleSelectId}
          folded={folded}
          onFold={searching ? undefined : foldColumn}
          onContextMenu={onIssueContextMenu}
          scrollTops={issueScrollPositions.current.columns}
          onScrollTop={rememberColumnScroll}
        />
      )}
      {error && (
        <div
          className="border-border border-t px-4 py-2 text-[12px] text-destructive"
          role="status"
        >
          {error}
        </div>
      )}
      {showShortcuts && <BoardShortcutSheet onClose={() => setShowShortcuts(false)} />}
      {/* Mounted outside the BulkBar's own conditional: confirming closes the
          rows, and the bar goes with the selection while the dialog is still
          animating out. */}
      {bulkClose && bulkCloseTargets.length > 0 && (
        <IssueBulkCloseDialog
          sessions={[]}
          issues={bulkCloseTargets}
          reason={bulkClose.reason}
          busy={bulkClosing}
          onOpenChange={(open) => !open && setBulkClose(null)}
          onConfirm={confirmBulkClose}
        />
      )}
      {selectedIds.length > 0 && (
        <BulkBar
          count={selectedIds.length}
          onStatus={bulkStatus}
          onPriority={bulkPriority}
          onDelete={bulkDelete}
          onClear={() => dispatchKey({ kind: 'clear' })}
        />
      )}
      {propMenu &&
        (() => {
          const target = issues.find((issue) => issue.id === propMenu.id)
          return target ? (
            <AnchoredIssueMenu
              issue={target}
              kind={propMenu.kind}
              roster={roster}
              labelPool={labelPool as string[]}
              onMoveIssue={moveIssue}
              onSetPriority={setPriority}
              onSetAssignee={setAssignee}
              onToggleLabel={toggleLabel}
              onClose={() => setPropMenu(null)}
            />
          ) : null
        })()}
      {ctxMenu &&
        (() => {
          const targets = ctxMenu.ids
            .map((id) => issues.find((issue) => issue.id === id))
            .filter((issue): issue is IssueViewModel => issue !== undefined)
          return targets.length > 0 && menuInputs ? (
            <Suspense fallback={null}>
              <IssueContextMenu
                poolInputs={menuInputs}
                issues={targets}
                allIssues={menuInputs.allIssues}
                anchor={ctxMenu.anchor}
                onClose={() => setCtxMenu(null)}
                onOpen={setOpenIssueId}
              />
            </Suspense>
          ) : null
        })()}
    </section>
  )
}
