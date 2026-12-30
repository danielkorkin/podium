/**
 * THE NOTICE TRAY (POD-6881, credential management spec §13): a bell in the
 * web and desktop header with the number of notices I have not read, and a list
 * behind it. What needs me comes first, from the one shared list (`needsYou`),
 * longest wait first; its count is beside the bell, in the bar. Opening a notice
 * marks it read and goes to what it is about. The rows are my synced
 * `inboxNotice` records, so a notice raised, read or resolved anywhere moves
 * this without a request.
 */

import { Popover } from '@base-ui/react/popover'
import type { SessionView } from '@podium/client-core/session-values'
import { here } from '@podium/client-graph/lookup'
import type { InboxNoticeModel } from '@podium/client-graph/models'
import {
  markAllNoticesRead,
  markNoticeRead,
  noticeDestination,
} from '@podium/client-graph/notice-inbox'
import { observer } from '@podium/client-graph/react'
import {
  type NeedsYouEntry,
  needsYou,
  noticesBesideNeeds,
} from '@podium/client-graph/worklist/needs-you'
import { needsYouQuestion, needsYouTitle } from '@podium/client-graph/worklist/needs-you-question'
import { sidebarView } from '@podium/client-graph/worklist/sidebar'
import { createLogger } from '@podium/logger'
import { asIssueId, needsYouLabel } from '@podium/model/browser'
import {
  AtSign,
  Bell,
  CircleHelp,
  DatabaseBackup,
  KeyRound,
  PackageX,
  Share2,
  Timer,
  TriangleAlert,
} from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useRef, useState } from 'react'
import { openNeed } from '@/app/open-need'
import { useShellActions } from '@/app/shell-data'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Hint } from '@/components/ui/hint'
import { CardAge } from '@/features/issues/CardAge'
import { NeedsYouIcon } from '@/lib/needs-you-icon'
import { cn } from '@/lib/utils'
import { sessionDisplayName } from '@/lib/WorkerLabel'
import { revealComment } from './reveal-comment'

const log = createLogger('web:notices')

type Actions = ReturnType<typeof useShellActions>

/** What opening a notice does: mark it read, then go to its subject. */
export function openNotice(notice: InboxNoticeModel, actions: Actions): void {
  if (notice.unread) {
    void markNoticeRead(actions.trpc, notice.noticeId).catch((error: unknown) => {
      log.warn('could not mark a notice read', { err: error })
    })
  }
  const to = noticeDestination(notice)
  switch (to.kind) {
    case 'issue':
      actions.setOpenIssueId(asIssueId(to.issueId))
      if (to.commentId !== undefined) revealComment(to.commentId)
      return
    case 'session':
      actions.navigateToSession(to.sessionId)
      return
    case 'machine':
      actions.openMachineSettings(to.machineId)
      return
    case 'overseer':
      actions.openOverseer(to.entryId ?? null)
      return
    case 'credential':
      actions.setView('settings')
      return
    case 'none':
      return
  }
}

const unreadBesideNeeds = (pool: Pool): number =>
  noticesBesideNeeds(pool).filter((id) => here(pool.model('inboxNotice', id))?.unread).length

const countLabel = (count: number): string => (count > 99 ? '99+' : String(count))

export const NoticeTray = observer(function NoticeTray(): JSX.Element {
  const pool = useWorklistPool()
  const actions = useShellActions()
  const [open, setOpen] = useState(false)
  const unread = pool ? unreadBesideNeeds(pool) : 0
  const label = unread > 0 ? `Notices, ${unread} unread` : 'Notices'
  // The update card is drawn above everything in its corner; while this list is
  // open it waits (updates.css).
  useEffect(() => {
    if (!open) return
    const root = document.documentElement
    root.dataset.noticesOpen = 'true'
    return () => {
      delete root.dataset.noticesOpen
    }
  }, [open])

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Hint label={label} side="bottom">
        <Popover.Trigger
          data-pressable
          className={cn(
            'notice-tray-trigger relative flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground',
            open && 'bg-secondary text-foreground',
          )}
          data-testid="notice-tray"
          aria-label={label}
        >
          <Bell size={16} aria-hidden="true" />
          {unread > 0 && (
            <span className="notice-count" data-testid="notice-count" aria-hidden="true">
              {countLabel(unread)}
            </span>
          )}
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          className="isolate z-(--layer-popover)"
        >
          <Popover.Popup className="popup-motion notice-panel" data-testid="notice-panel">
            {pool && <NoticeList pool={pool} actions={actions} onOpened={() => setOpen(false)} />}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
})

type Pool = NonNullable<ReturnType<typeof useWorklistPool>>

const NoticeList = observer(function NoticeList({
  pool,
  actions,
  onOpened,
}: {
  pool: Pool
  actions: Actions
  onOpened: () => void
}): JSX.Element {
  const ids = noticesBesideNeeds(pool)
  const needs = needsYou(pool).entries
  const unread = unreadBesideNeeds(pool)
  if (ids.length === 0 && needs.length === 0) {
    return (
      <p className="notice-empty" data-testid="notice-empty">
        {/* Before the first download lands, an empty list says nothing yet. */}
        {sidebarView(pool).loading ? 'Loading…' : 'Nothing needs you, and no notices.'}
      </p>
    )
  }
  return (
    <>
      <NeedList pool={pool} needs={needs} actions={actions} onOpened={onOpened} />
      {ids.length > 0 && (
        <>
          <div className="notice-panel-head">
            <h2>Notices</h2>
            <button
              type="button"
              data-pressable
              className="notice-mark-all"
              data-testid="notice-mark-all"
              disabled={unread === 0}
              onClick={() => {
                void markAllNoticesRead(actions.trpc).catch((error: unknown) => {
                  log.warn('could not mark notices read', { err: error })
                })
              }}
            >
              Mark all read
            </button>
          </div>
          <ul className="notice-list">
            {ids.map((id) => (
              <NoticeRow key={id} pool={pool} id={id} actions={actions} onOpened={onOpened} />
            ))}
          </ul>
        </>
      )}
    </>
  )
})

/** Before "N more". */
const NEEDS_SHOWN = 5

/**
 * What needs me. A row whose need is met leaves at once, but while the pointer
 * is on the list its space stays, so the next row does not slide under a click.
 */
function NeedList({
  pool,
  needs,
  actions,
  onOpened,
}: {
  pool: Pool
  needs: readonly NeedsYouEntry[]
  actions: Actions
  onOpened: () => void
}): JSX.Element | null {
  const [all, setAll] = useState(false)
  const [pointed, setPointed] = useState(false)
  const held = useRef(needs)
  if (!pointed) held.current = needs
  else {
    const known = new Set(held.current.map((need) => need.key))
    const added = needs.filter((need) => !known.has(need.key))
    if (added.length > 0) held.current = [...held.current, ...added]
  }
  if (held.current.length === 0) return null
  const live = new Set(needs.map((need) => need.key))
  const shown = all ? held.current : held.current.slice(0, NEEDS_SHOWN)
  const more = held.current.length - shown.length
  return (
    <>
      <div className="notice-panel-head">
        <h2>Needs you</h2>
      </div>
      {/* Only the pointer is watched; the rows are the controls. */}
      <ul
        className="notice-list"
        onPointerEnter={() => setPointed(true)}
        onPointerLeave={() => setPointed(false)}
      >
        {shown.map((need) => (
          <NeedRow
            key={need.key}
            pool={pool}
            need={need}
            gone={!live.has(need.key)}
            actions={actions}
            onOpened={onOpened}
          />
        ))}
        {more > 0 && (
          <li>
            <button
              type="button"
              data-pressable
              className="notice-more"
              data-testid="needs-more"
              onClick={() => setAll(true)}
            >
              {more} more
            </button>
          </li>
        )}
      </ul>
    </>
  )
}

/** An agent, a task or an item of the overseer's that needs me, from the list every screen reads. */
const NeedRow = observer(function NeedRow({
  pool,
  need,
  gone,
  actions,
  onOpened,
}: {
  pool: Pool
  need: NeedsYouEntry
  /** Met while the pointer was on the list: only its space is left. */
  gone: boolean
  actions: Actions
  onOpened: () => void
}): JSX.Element {
  const about = [
    need.sessionId !== null &&
      sessionDisplayName(pool.sessionObject(need.sessionId) as unknown as SessionView),
    needsYouTitle(pool, need),
    need.issueId === null && needsYouQuestion(pool, need),
  ].filter(Boolean)
  return (
    <li>
      <button
        type="button"
        data-pressable
        className="notice-row"
        data-testid={gone ? undefined : 'need-row'}
        style={gone ? { visibility: 'hidden' } : undefined}
        data-unread="true"
        onClick={() => {
          openNeed(need, actions)
          onOpened()
        }}
      >
        <NeedsYouIcon reason={need.reason} size={14} className="notice-row-icon" />
        <span className="notice-row-text">
          <span className="notice-row-title">{needsYouLabel(need.reason)}</span>
          <span className="notice-row-body">{about.join(' · ')}</span>
        </span>
        {need.sinceMs > 0 && (
          <span className="notice-row-age">
            <CardAge stamp={new Date(need.sinceMs).toISOString()} />
          </span>
        )}
      </button>
    </li>
  )
})

const KIND_ICON: Record<string, typeof AtSign> = {
  mention: AtSign,
  'credential-attention': KeyRound,
  'credential-shared': Share2,
  'harness-install-failing': PackageX,
  'harness-ledger-rebuilt': DatabaseBackup,
  'projector-lagging': Timer,
  'runtime-event-set-aside': TriangleAlert,
  'concertmaster-ask': CircleHelp,
  'overseer-blocked': CircleHelp,
}

const NoticeRow = observer(function NoticeRow({
  pool,
  id,
  actions,
  onOpened,
}: {
  pool: Pool
  id: string
  actions: Actions
  onOpened: () => void
}): JSX.Element | null {
  const notice = here(pool.model('inboxNotice', id))
  if (notice === undefined) return null
  const Icon = KIND_ICON[notice.kind] ?? Bell
  return (
    <li>
      <button
        type="button"
        data-pressable
        className="notice-row"
        data-testid="notice-row"
        data-unread={notice.unread ? 'true' : undefined}
        onClick={() => {
          openNotice(notice, actions)
          onOpened()
        }}
      >
        <Icon size={14} aria-hidden="true" className="notice-row-icon" />
        <span className="notice-row-text">
          <span className="notice-row-title">{notice.title}</span>
          {notice.body && <span className="notice-row-body">{notice.body}</span>}
        </span>
        <span className="notice-row-age">
          <CardAge stamp={notice.createdAt} />
        </span>
        {notice.unread && (
          <>
            <span className="notice-row-dot" aria-hidden="true" />
            <span className="sr-only">Unread</span>
          </>
        )}
      </button>
    </li>
  )
})
