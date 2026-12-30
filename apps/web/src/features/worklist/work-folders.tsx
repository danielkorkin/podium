import { useCommands } from '@podium/client-core/react'
/**
 * THE CALM SIDEBAR'S FOLDERS (POD-2074, design 4a / 7a / 7b).
 *
 * The column used to stack, per project, a 35px mono band, the open rows, a
 * `4 snoozed` tail and a `1 closed` tail with its own Archive all. Now one
 * filter at the top picks Open, Snoozed or Closed, and each project is
 * a plain folder under a hairline: chevron, name, count. The rarer controls
 * (drag grip, ⋯ options, +) appear only on hover, so the resting column is
 * names and rows.
 */
import { mergeVisibleProjectOrder } from '@podium/client-core/values'
import { myPreferences } from '@podium/client-graph/per-user-records'
import { projectCheckout, projectGitHubEntries } from '@podium/client-graph/project-github'
import { observer } from '@podium/client-graph/react'
import { Archive, ChevronRight, Ellipsis, GripVertical, ListFilter, Pin, Plus } from 'lucide-react'
import type { JSX, PointerEvent as ReactPointerEvent } from 'react'
import { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { openAddProject } from '@/app/desktop-menu'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { openProjectGitHub } from '@/features/github/open-project-github'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import { cn } from '@/lib/utils'
import { EASE_OUT_CSS, MOTION_S } from './worklist-motion-tokens'

// The sidebar needs the project row at startup, but the branch editor and its
// settings request belong to the menu opening.
const RepoBaseBranchMenu = lazy(() =>
  throughRestarts(() => import('@/lib/BaseBranchMenu')).then((module) => ({
    default: module.RepoBaseBranchMenu,
  })),
)

export type WorkLane = 'open' | 'snoozed' | 'closed'

const LANES: readonly { lane: WorkLane; label: string }[] = [
  { lane: 'open', label: 'Open' },
  { lane: 'snoozed', label: 'Snoozed' },
  { lane: 'closed', label: 'Closed' },
]

const laneLabel = (lane: WorkLane): string =>
  LANES.find((item) => item.lane === lane)?.label ?? 'Open'

/** Which tasks the list shows: open ones, snoozed ones or closed ones. */
export function LaneFilter({
  lane,
  counts,
  onChange,
}: {
  lane: WorkLane
  counts: Readonly<Record<WorkLane, number>>
  onChange: (lane: WorkLane) => void
}): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <IconButton
            label={`Show open, snoozed or closed tasks. Now: ${laneLabel(lane).toLowerCase()}`}
            hint="Open, snoozed or closed"
            hintSide="bottom"
            size="default"
            className={cn(
              lane === 'open' ? 'text-muted-foreground' : 'bg-wash-strong text-text-strong',
            )}
            data-testid="work-lane-switch"
            data-lane={lane}
          >
            <ListFilter aria-hidden="true" />
          </IconButton>
        }
      />
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuRadioGroup value={lane} onValueChange={(next) => onChange(next as WorkLane)}>
          {LANES.map((item) => (
            <DropdownMenuRadioItem
              key={item.lane}
              value={item.lane}
              closeOnClick
              data-testid={`work-lane-${item.lane}`}
            >
              {item.label}
              <span className="ml-auto text-text-dim tabular-nums">{counts[item.lane]}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Says that the list is not the open tasks, and leads back to them. */
export function LaneLine({
  lane,
  count,
  onBack,
}: {
  lane: WorkLane
  count: number
  onBack: () => void
}): JSX.Element {
  return (
    <div
      data-testid="work-lane-line"
      className="flex h-7 flex-none items-center justify-between pr-3 pb-1 pl-4 type-secondary"
    >
      <span className="font-medium text-foreground">
        {laneLabel(lane)} <span className="font-normal text-text-dim tabular-nums">{count}</span>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="text-muted-foreground"
        onClick={onBack}
      >
        Back to open
      </Button>
    </div>
  )
}

/** The Closed lane's count and the most recent bulk archive's Undo. */
export function ClosedLaneHeader({
  count,
  archivedCount = 0,
  archiving = false,
  onArchiveAll,
  onUndo,
}: {
  count: number
  archivedCount?: number
  archiving?: boolean
  onArchiveAll: () => void
  onUndo: () => void
}): JSX.Element | null {
  const content = useRef<HTMLDivElement | null>(null)
  const hasUndo = archivedCount > 0
  const shownUndo = useRef(hasUndo)
  const reduceMotion = useReducedMotion()
  useLayoutEffect(() => {
    if (shownUndo.current === hasUndo) return
    shownUndo.current = hasUndo
    if (reduceMotion || typeof content.current?.animate !== 'function') return
    const animation = content.current.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: MOTION_S.lane * 1000,
      easing: EASE_OUT_CSS,
    })
    return () => animation.cancel()
  }, [hasUndo, reduceMotion])
  if (count === 0 && archivedCount === 0) return null
  return (
    <div
      className="closed-lane-card mx-3 mt-[10px] mb-[10px] flex-none rounded-[8px] bg-(--work-well) py-[10px] pr-[10px] pl-3"
      data-testid="closed-lane-header"
    >
      <div ref={content} className="closed-lane-content flex items-center gap-[10px]">
        <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
          <span aria-live="polite" className="text-[12px] font-medium text-text-strong">
            {archiving
              ? 'Archiving…'
              : archivedCount > 0
                ? `${archivedCount} ${archivedCount === 1 ? 'task' : 'tasks'} archived`
                : `${count} closed this week`}
          </span>
          {archivedCount === 0 && (
            <span title="Cleared after 7 days" className="truncate text-[11px] text-text-dim">
              Cleared after 7 days
            </span>
          )}
        </div>
        {archivedCount > 0 ? (
          <button
            data-pressable
            type="button"
            onClick={onUndo}
            disabled={archiving}
            data-testid="closed-issues-undo"
            className="h-7 flex-none rounded-[6px] px-2 text-[11.5px] font-medium text-text-strong underline decoration-border-strong underline-offset-[3px] hover:decoration-text-dim disabled:cursor-default disabled:text-text-dim disabled:no-underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-strong"
          >
            Undo
          </button>
        ) : (
          <button
            data-pressable
            type="button"
            aria-label={`Archive all ${count} closed ${count === 1 ? 'task' : 'tasks'}`}
            onClick={onArchiveAll}
            data-testid="closed-issues-archive-all"
            className="closed-lane-archive flex h-7 flex-none items-center gap-[5px] rounded-[6px] border border-border-strong bg-chip px-[10px] text-[11.5px] font-medium text-foreground hover:text-text-strong focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-strong"
          >
            <Archive size={12} className="text-text-dim" aria-hidden="true" />
            Archive all
          </button>
        )}
      </div>
    </div>
  )
}

/** What a folder's ⋯ menu can do. Absent entries are not offered. */
export interface FolderMenu {
  onMoveUp?: () => void
  onMoveDown?: () => void
  onToggle: () => void
  onCollapseAll?: () => void
  onExpandAll?: () => void
  /** The project's registered repository, when it is one: offers its pull requests, GitHub
   *  issues and branches, and "Base branch…". */
  repo?: { repoId: string; path: string }
}

/**
 * One project's folder header (design 7a). Chevron, name and count rest;
 * the grip (left), ⋯ and + come in on hover or focus. An EMPTY project is the
 * same header greyed with its chevron shut — it keeps its place in the order
 * instead of moving to a separate "No open tasks" list.
 */
export function ProjectFolderHeader({
  label,
  count,
  collapsed,
  empty = false,
  pinned = false,
  dragging = false,
  onToggle,
  onGripDown,
  onNewTask,
  menu,
  testId = 'project-group-label',
}: {
  label: string
  count: number
  collapsed: boolean
  /** Nothing in this lane: greyed, shut, and not a disclosure. */
  empty?: boolean
  /** The Pinned folder above every project: a pin, no grip, no +. */
  pinned?: boolean
  /** This header is being dragged. */
  dragging?: boolean
  onToggle: () => void
  onGripDown?: (event: ReactPointerEvent) => void
  onNewTask?: () => void
  menu?: FolderMenu
  testId?: string
}): JSX.Element {
  const shut = collapsed || empty
  return (
    <div
      className={cn(
        'group/folder relative mx-1 flex h-[30px] flex-none items-center rounded-[7px] transition-[background-color,box-shadow] duration-(--motion-press)',
        dragging
          ? 'bg-chip shadow-[0_0_0_1px_var(--border-strong),0_4px_12px_-4px_rgb(29_28_25/0.18)]'
          : 'hover:bg-(--work-row-hover-bg)',
      )}
      data-testid="project-folder-header"
      data-dragging={dragging ? 'true' : undefined}
    >
      {onGripDown && (
        <span
          title="Drag to reorder"
          aria-hidden="true"
          data-testid="folder-grip"
          onPointerDown={onGripDown}
          style={{ touchAction: 'none' }}
          className={cn(
            'absolute top-[9px] -left-[3px] z-[1] flex size-3 cursor-grab items-center justify-center text-text-dim opacity-0 transition-opacity duration-(--motion-press) group-hover/folder:opacity-100 group-focus-within/folder:opacity-100',
            dragging && 'cursor-grabbing opacity-100',
          )}
        >
          <GripVertical size={12} />
        </span>
      )}
      <button
        data-pressable
        type="button"
        data-testid={testId}
        data-collapsed={shut ? 'true' : 'false'}
        aria-expanded={empty ? undefined : !collapsed}
        disabled={empty}
        onClick={onToggle}
        title={empty ? `${label} — nothing here` : `${collapsed ? 'Expand' : 'Collapse'} ${label}`}
        className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-[7px] pr-1 pl-2 text-left focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-strong focus-visible:outline-offset-[-2px] disabled:cursor-default"
      >
        {pinned ? (
          <Pin size={10} aria-hidden="true" className="mx-px flex-none text-text-faint" />
        ) : (
          <ChevronRight
            size={12}
            aria-hidden="true"
            className={cn(
              // Turns with the fold it opens: same length, same curve (POD-2080).
              'flex-none text-text-faint transition-transform duration-(--motion-structure)',
              !shut && 'rotate-90',
            )}
          />
        )}
        <span
          className={cn(
            'min-w-0 truncate text-[12.5px] font-semibold',
            empty ? 'text-text-dim' : 'text-foreground',
          )}
        >
          {label}
        </span>
        <span
          className="flex-none font-mono text-[11px] tabular-nums text-text-dim"
          data-testid="project-group-count"
        >
          {count}
        </span>
      </button>
      {menu && <FolderOptions label={label} collapsed={collapsed} empty={empty} menu={menu} />}
      {onNewTask && (
        <button
          data-pressable
          type="button"
          title={`New task in ${label}`}
          aria-label={`New task in ${label}`}
          data-testid="folder-new-task"
          onClick={onNewTask}
          className="mr-[6px] flex size-[22px] flex-none items-center justify-center rounded-[6px] text-text-dim transition-colors hover:bg-accent hover:text-text-strong focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-strong"
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

/** Drawn only while the menu is open, so a resting sidebar reads no checkouts for it. */
const ProjectGitHubItems = observer(function ProjectGitHubItems({
  label,
  project,
}: {
  label: string
  project: NonNullable<FolderMenu['repo']>
}): JSX.Element | null {
  const pool = useWorklistPool()
  const checkout = pool ? projectCheckout(pool, project) : undefined
  if (!checkout) return null
  return (
    <>
      {projectGitHubEntries(checkout).map((entry) => (
        <DropdownMenuItem
          key={entry.tab}
          onClick={() => openProjectGitHub({ ...checkout, name: label, tab: entry.tab })}
        >
          {entry.label}
        </DropdownMenuItem>
      ))}
    </>
  )
})

function FolderOptions({
  label,
  collapsed,
  empty,
  menu,
}: {
  label: string
  collapsed: boolean
  empty: boolean
  menu: FolderMenu
}): JSX.Element {
  const trigger = useRef<HTMLButtonElement>(null)
  const [branchOpen, setBranchOpen] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              ref={trigger}
              data-pressable
              type="button"
              title="Project options"
              aria-label={`${label} options`}
              data-testid="folder-options"
              className="flex size-[22px] flex-none items-center justify-center rounded-[6px] text-text-dim opacity-0 transition-[opacity,color,background-color] duration-(--motion-press) group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 hover:bg-accent hover:text-text-strong focus-visible:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-border-strong data-[popup-open]:opacity-100"
            />
          }
        >
          <Ellipsis size={14} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem disabled={!menu.onMoveUp} onClick={menu.onMoveUp}>
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!menu.onMoveDown} onClick={menu.onMoveDown}>
            Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {!empty && (
            <DropdownMenuItem onClick={menu.onToggle}>
              {collapsed ? 'Expand' : 'Collapse'}
            </DropdownMenuItem>
          )}
          {menu.onCollapseAll && (
            <DropdownMenuItem onClick={menu.onCollapseAll}>Collapse all projects</DropdownMenuItem>
          )}
          {menu.onExpandAll && (
            <DropdownMenuItem onClick={menu.onExpandAll}>Expand all projects</DropdownMenuItem>
          )}
          {menu.repo && (
            <>
              <DropdownMenuSeparator />
              <ProjectGitHubItems label={label} project={menu.repo} />
              <DropdownMenuItem onClick={() => setBranchOpen(true)}>Base branch…</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* A second menu on the same ⋯, so the branch field is not nested inside
        the options list's typeahead. It opens as the options menu closes. */}
      {menu.repo && (
        <DropdownMenu modal={false} open={branchOpen} onOpenChange={setBranchOpen}>
          {branchOpen && (
            <Suspense fallback={null}>
              <RepoBaseBranchMenu
                repoId={menu.repo.repoId}
                path={menu.repo.path}
                align="end"
                anchor={trigger.current}
                onDone={() => setBranchOpen(false)}
              />
            </Suspense>
          )}
        </DropdownMenu>
      )}
    </>
  )
}

/** A band as the order writer needs it: the key plus every alias it answers to. */
export interface OrderedProject {
  key: string
  name: string
  aliases: readonly string[]
}

/**
 * The project-order writer shared by the
 * folder drag and the ⋯ menu's Move up / Move down: the same `repoOrder`
 * setting, merged so projects not on screen keep their saved slots.
 */
export function useProjectOrderWriter(): (projects: readonly OrderedProject[]) => Promise<void> {
  const setPreferences = useCommands<Trpc>().preferences.setPreferences
  const pool = useWorklistPool()
  return useCallback(
    async (projects) => {
      // My saved order, read at the moment of the write (POD-6673: my synced
      // preferences), so projects not on screen keep their saved slots.
      const savedOrder = (pool ? myPreferences(pool)?.repoOrder : undefined) ?? []
      await setPreferences({
        'sidebar.repoSort': 'custom',
        'sidebar.repoOrder': mergeVisibleProjectOrder(
          projects.map((project) => ({ ...project, aliases: [...project.aliases] })),
          [...savedOrder],
        ),
      })
    },
    [setPreferences, pool],
  )
}

/**
 * Move `key` within `full` so it lands where it now sits in `visible` (a
 * subset). Projects not on screen keep their relative places: the moved one is
 * inserted before the visible project that now follows it.
 */
export function placeInFullOrder(
  full: readonly string[],
  visible: readonly string[],
  key: string,
): string[] {
  const at = visible.indexOf(key)
  const rest = full.filter((item) => item !== key)
  const next = visible[at + 1]
  if (next === undefined) {
    const previous = visible[at - 1]
    const index = previous === undefined ? rest.length : rest.indexOf(previous) + 1
    rest.splice(index, 0, key)
    return rest
  }
  rest.splice(rest.indexOf(next), 0, key)
  return rest
}

/** Add repository, pinned under the list. */
export function AddRepositoryFooter(): JSX.Element {
  return (
    <div className="relative z-[1] flex-none border-t border-hairline-bar px-3 py-1.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid="add-repository"
        onClick={openAddProject}
        className="w-full justify-start gap-2 px-2 text-muted-foreground"
      >
        <Plus aria-hidden="true" />
        Add repository
      </Button>
    </div>
  )
}
