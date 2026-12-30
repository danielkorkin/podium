import type { SessionView } from '@podium/client-core/session-values'
/**
 * The issue page's header: repo breadcrumb, the copyable display ref, prev/next
 * navigation, and the `…` overflow menu. Split out of IssuePage.tsx (POD-646).
 *
 * The overflow menu is a RENDERER over `./issue-page-menu.ts` — it walks the
 * entry list, draws separators where the config says a group starts, and maps
 * each id to a handler. It contains no eligibility logic of its own, which is
 * what keeps this menu and any other renderer of the same config (a command
 * palette) offering the same set. See that module's header for the rights
 * predicate and its ownership note.
 */
import { motionPhase } from '@podium/client-core/values'
import type { SessionModel } from '@podium/client-graph/models'
import { issueCheckout } from '@podium/client-graph/project-github'
import { needsYou } from '@podium/client-graph/worklist/needs-you'
import type { IssueId } from '@podium/model/browser'
import { isFinished, needsYouLabel, worksNow } from '@podium/model/browser'
import { issueDisplayRef } from '@podium/protocol'
import { ArrowLeft, ChevronDown, ChevronUp, MoreHorizontal } from 'lucide-react'
import { Fragment, type JSX, useRef, useState } from 'react'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { ScreenRefreshMark } from '@/components/ScreenRefreshMark'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { copyToClipboard } from '@/lib/clipboard'
import { useConfirm } from '@/lib/hooks/use-confirm'
import { WorkingMark } from '@/lib/motion'
import { needsYouDot, needsYouInk } from '@/lib/needs-you-icon'
import { cn } from '@/lib/utils'
import { issueRefLong } from '../issue-card'
import type { IssuePageCommands } from '../issue-page-commands'
import { repoMatesOf } from '../issue-page-model'
import { FlagForHumanDialog } from './FlagForHumanDialog'
import { edgeIssue, useIssueEdgeResolver } from './issue-edges'
import { issueObserver as observer } from './issue-observer'
import { useIssuePageCatalog, useIssuePageContext } from './issue-page-data'
import {
  type IssuePageMenuAction,
  type IssuePageMenuEntry,
  issuePageMenuEntries,
  startsGroup,
} from './issue-page-menu'
import { openGitHubItem } from './open-github-item'

export const IssueDetailHeader = observer(function IssueDetailHeader({
  issue,
  repoName,
  busy,
  commands,
  targets,
  sessions: suppliedSessions,
  prev,
  next,
  onBack,
  onNavigate,
}: {
  issue: IssueViewModel
  repoName: string
  busy: boolean
  commands: IssuePageCommands
  /** Repo-mates — supersede/duplicate targets, from the page model. */
  targets?: IssueViewModel[]
  /** Member sessions — the header's live-state readout (POD-591). */
  sessions?: SessionView[]
  prev?: IssueId
  next?: IssueId
  onBack: () => void
  onNavigate: (id: IssueId) => void
}): JSX.Element {
  const page = useIssuePageContext()
  const resolve = useIssueEdgeResolver()
  const parent = edgeIssue(resolve(issue.parentId))
  const held = suppliedSessions ?? page?.views.row(issue.id).activeSessions
  // The bar draws at once: sessions still on their way (or offline) read as
  // no live readout yet, never as a missing header (POD-7579).
  const members = typeof held === 'symbol' ? undefined : held
  const phases = (members ?? []).map((session) =>
    'motion' in session
      ? isFinished(issue)
        ? 'done'
        : (session as SessionModel).motion
      : motionPhase(session, issue),
  )
  const working = isFinished(issue) ? 0 : (members ?? []).filter(worksNow).length
  const pool = useWorklistPool()
  const need = pool ? needsYou(pool).forTask(issue.id)[0] : undefined
  const asks = pool ? need !== undefined : issue.needsHuman || phases.includes('waiting')
  return (
    <header className="flex h-10 flex-none items-center gap-2 border-hairline-bar border-b bg-bar px-3">
      <ScreenRefreshMark refreshing={page?.views.row(issue.id).refreshing ?? false} />
      <IconButton label="Back" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" />
      </IconButton>
      {/* ONE BASELINE (POD-1224). The crumbs mix a 11.5px sans repo name with
          10.5px mono refs, and `items-center` on the bar centred each one's LINE
          BOX — two fonts at two sizes have different ascent/descent, so centring
          the boxes put the baselines a pixel apart and the chain read as
          stepped. They are their own baseline-aligned group now, and that group
          is what the bar centres. `leading-none` so the group's own box is the
          text and nothing else. */}
      <div className="flex min-w-0 items-baseline gap-2 leading-none">
        <span className="text-[11.5px] text-text-dim">{repoName}</span>
        <span className="text-[11.5px] text-text-dim">›</span>
        {parent && (
          <>
            <button
              data-pressable
              type="button"
              className="relative max-w-[160px] font-mono text-[11px] text-text-dim tabular-nums leading-none before:absolute before:-inset-y-[7px] before:inset-x-0 before:content-[''] hover:text-foreground"
              title={`${issueDisplayRef(parent)} · ${'authoredTitle' in parent ? parent.authoredTitle : parent.title}${parent.archived ? ' · archived' : ''}`}
              onClick={() => onNavigate(parent.id)}
            >
              <span className="block truncate">
                {issueDisplayRef(parent)}
                {parent.archived ? ' · archived' : ''}
              </span>
            </button>
            <span className="text-[11.5px] text-text-dim">›</span>
          </>
        )}
        <button
          data-pressable
          type="button"
          className="relative cursor-pointer rounded font-mono text-[11px] text-foreground tabular-nums leading-none before:absolute before:-inset-y-[7px] before:inset-x-0 before:content-[''] hover:text-primary"
          title={`${issueDisplayRef(issue)} · ${'authoredTitle' in issue ? issue.authoredTitle : issue.title} — click to copy "${issueDisplayRef(issue)}"`}
          onClick={() =>
            copyToClipboard(issueDisplayRef(issue), `Copied ${issueDisplayRef(issue)}`)
          }
        >
          {issueDisplayRef(issue)}
        </button>
      </div>

      {/* TRANSIENT URGENCY ONLY (POD-635). This band is always on screen, so it
          carries the two facts that decide whether this task is your next move:
          does it need you, and is anything computing.

          It used to carry the git chip too — branch, merge axis, dirty count —
          while the rail's Branch section carried the same three, three hundred
          pixels to the right and always visible beside it. DESIGN.md's git rule
          is that one git fact is never restated in two places, and the band
          repeating what the rail already said is what made the top of the page
          read as an instrument cluster rather than the start of a document. */}
      {(asks || working > 0) && (
        <div className="ml-1 flex min-w-0 items-center gap-2.5 self-center border-hairline-bar border-l py-1 pl-2.5">
          {asks && (
            <span
              className={cn(
                'flex flex-none items-center gap-1.5 text-[11px] leading-none',
                needsYouInk(need?.reason),
              )}
            >
              <span
                className={cn('size-[5px] rounded-full', needsYouDot(need?.reason))}
                aria-hidden="true"
              />
              {needsYouLabel(need?.reason)}
            </span>
          )}
          {working > 0 && (
            <span className="flex flex-none items-center gap-1.5 font-mono shell-type-micro text-live tabular-nums">
              <WorkingMark size={12} />
              {working} working
            </span>
          )}
        </div>
      )}

      <div className="ml-auto flex items-center gap-1">
        <IconButton label="Previous task" disabled={!prev} onClick={() => prev && onNavigate(prev)}>
          <ChevronUp size={15} aria-hidden="true" />
        </IconButton>
        <IconButton label="Next task" disabled={!next} onClick={() => next && onNavigate(next)}>
          <ChevronDown size={15} aria-hidden="true" />
        </IconButton>
        <IssueOverflowMenu
          issue={issue}
          busy={busy}
          commands={commands}
          targets={targets}
          onDeleted={onBack}
        />
      </div>
    </header>
  )
})

/**
 * The header `…` overflow menu. `commands` is the page's named-command set
 * (toast-wrapping runner included); `onDeleted` returns to the board after a
 * confirmed delete or restore.
 */
export const IssueOverflowMenu = observer(function IssueOverflowMenu({
  issue,
  busy,
  commands,
  targets: suppliedTargets,
  onDeleted,
}: {
  issue: IssueViewModel
  busy: boolean
  commands: IssuePageCommands
  targets?: IssueViewModel[]
  onDeleted: () => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const [targetQuery, setTargetQuery] = useState('')
  const [flagging, setFlagging] = useState(false)
  // A ref: the menu unmounts in the same render that opens the dialog.
  const openedDialog = useRef(false)
  const confirm = useConfirm()
  const pool = useWorklistPool()
  const page = useIssuePageContext()
  const catalog = useIssuePageCatalog(
    open && suppliedTargets === undefined,
    targetQuery,
    issue.repoPath,
  )
  const targets = suppliedTargets ?? repoMatesOf(catalog, issue)
  const hasTargets = page?.views.row(issue.id).hasTargets ?? true
  const entries = issuePageMenuEntries({ issue, targetCount: targets.length || Number(hasTargets) })

  const handleDelete = async (): Promise<void> => {
    const sessionCount = (issue.memberSessionIds ?? []).length
    // A count the device does not hold is never stated (POD-7581).
    const sessions = issue.sessionsUnknown
      ? 'its sessions'
      : `${sessionCount} session${sessionCount === 1 ? '' : 's'}`
    const ok = await confirm({
      title: 'Delete this task?',
      description:
        sessionCount === 0 && !issue.sessionsUnknown
          ? `"${issueRefLong(issue)}". It can be restored.`
          : `"${issueRefLong(issue)}" and ${sessions}. The task and sessions can be restored; running processes will be stopped.`,
      confirmLabel: 'Delete',
    })
    if (!ok) return
    commands.deleteIssue(onDeleted)
  }

  const handleArchive = async (): Promise<void> => {
    if (issue.archived) {
      commands.toggleArchived()
      return
    }
    const subtree = issue.childCount > 0
    const open = !isFinished(issue)
    if (open || subtree) {
      const ok = await confirm({
        title: open ? 'Archive this open task?' : 'Archive this task?',
        description: subtree
          ? 'It and every sub-task beneath it will leave active views.'
          : 'It will leave active views.',
        confirmLabel: 'Archive',
      })
      if (!ok) return
    }
    commands.toggleArchived()
  }

  const openLinked = (url: string | null | undefined): void => {
    if (url) openGitHubItem(pool ? issueCheckout(pool, issue) : undefined, url)
  }

  const fire: Record<IssuePageMenuAction, () => void> = {
    'copy-branch': () => copyToClipboard(issue.branch ?? '', 'Copied branch name'),
    'open-linear': () => window.open(issue.linearUrl, '_blank', 'noopener,noreferrer'),
    'open-pull-request': () => openLinked(issue.prUrl),
    'open-github-issue': () => openLinked(issue.githubIssueUrl),
    'toggle-pin': commands.togglePinned,
    'toggle-archive': () => void handleArchive(),
    'flag-human': () => {
      openedDialog.current = true
      setFlagging(true)
    },
    // Submenu entries fire per target, not on the trigger.
    supersede: () => {},
    duplicate: () => {},
    delete: handleDelete,
    restore: () => commands.restoreIssue(onDeleted),
  }

  const pickTarget = (entry: IssuePageMenuEntry, id: IssueId): void => {
    if (entry.id === 'supersede') commands.supersedeWith(id)
    else if (entry.id === 'duplicate') commands.duplicateOf(id)
  }

  return (
    <>
      <DropdownMenu
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) openedDialog.current = false
          if (!next) setTargetQuery('')
        }}
      >
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="More actions"
              disabled={busy}
            >
              <MoreHorizontal size={16} aria-hidden="true" />
            </Button>
          }
        />
        {open && (
          <DropdownMenuContent
            align="end"
            className="w-52"
            // The dialog it opened has the cursor in its field; the menu must not take it back.
            finalFocus={() => !openedDialog.current}
          >
            {entries.map((entry, index) => {
              const Icon = entry.icon(issue)
              const label = entry.label(issue)
              return (
                <Fragment key={entry.id}>
                  {startsGroup(entries, index) && <DropdownMenuSeparator />}
                  {entry.submenu === 'issue-targets' ? (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-64 overflow-y-auto">
                        {suppliedTargets === undefined && (
                          <input
                            aria-label="Search task targets"
                            placeholder="Search tasks…"
                            value={targetQuery}
                            className="mx-1 mb-1 h-7 rounded border border-border bg-background px-2 text-xs"
                            onChange={(event) => setTargetQuery(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key !== 'Escape') event.stopPropagation()
                            }}
                          />
                        )}
                        {targets.map((t) => (
                          <DropdownMenuItem key={t.id} onClick={() => pickTarget(entry, t.id)}>
                            {issueRefLong(t)}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  ) : (
                    <DropdownMenuItem
                      onClick={fire[entry.id]}
                      variant={entry.danger ? 'destructive' : 'default'}
                    >
                      <Icon aria-hidden="true" className="size-3.5 flex-none" /> {label}
                    </DropdownMenuItem>
                  )}
                </Fragment>
              )
            })}
          </DropdownMenuContent>
        )}
      </DropdownMenu>
      {flagging && (
        <FlagForHumanDialog onClose={() => setFlagging(false)} onFlag={commands.flagForHuman} />
      )}
    </>
  )
})
