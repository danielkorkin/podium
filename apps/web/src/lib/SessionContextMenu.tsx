import { useClientRuntime, useCommands } from '@podium/client-core/react'
import type { SessionView } from '@podium/client-core/session-values'
import { reposToViews } from '@podium/client-core/values'
import { LOADING } from '@podium/client-graph'
import {
  type MissionActionInputs,
  missionView,
  readMissionHandoffTargets,
} from '@podium/client-graph/mission-view'
import {
  CLOUD_PLACE,
  type CloudPlace,
  cloudHandoffRejection,
  handoffAvailability,
  isSnoozed,
  type Placement,
  snoozeUntil1h,
  snoozeUntilTomorrow5am,
} from '@podium/model/browser'
import {
  AlarmClock,
  AlarmClockOff,
  ArchiveRestore,
  ArrowRightLeft,
  Mail,
  MailOpen,
  MessageSquareText,
  Moon,
  Pencil,
  Play,
  Square,
  Trash2,
} from 'lucide-react'
import { type JSX, useCallback, useState } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { ContextMenu, ContextMenuHeading } from '@/components/ui/context-menu'
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import { CloudHandoffItem, useCloudHandoff } from '@/features/machines/cloud-place'
import { useSessionGuard } from '@/lib/hooks/use-session-guard'
import { useFeature } from '@/lib/use-feature'
import { useDeadlineNow } from './clock-hooks'
import { MENU_EMPTY, MENU_HINT } from './menu-surface'
import {
  type ContextMenuAnchor,
  handoffBlockerText,
  handoffRejectionText,
  sessionMenuEligibility,
} from './session-context-menu'
import { useSessionHandoff } from './session-handoff'
import { cn } from './utils'
import { sessionDisplayName } from './WorkerLabel'

/**
 * Right-click context menu for a session — the same actions the panel/agent
 * toolbars expose (rename, pin, snooze, hibernate, resume, BTW, end, delete),
 * gathered in one place so they're reachable without hunting hover targets. Used
 * by the sidebar panel rows and the FLIGHT DECK, which is where sessions live;
 * POD-710 took it off the tab, because a tab is a view and a menu that can kill
 * an agent from one is exactly the tab/session conflation that work undoes. The
 * tab's own menu instead offers "Reveal in flight deck" (POD-1077), so the
 * boundary costs reach rather than access.
 */
export interface SessionContextMenuProps {
  session: SessionView
  anchor: ContextMenuAnchor
  onClose: () => void
  onRename: () => void
  poolInputs: Pick<MissionActionInputs, 'repos' | 'machines' | 'issue'>
}
export function SessionContextMenu({
  session,
  anchor,
  onClose,
  onRename,
  poolInputs,
}: SessionContextMenuProps): JSX.Element {
  const owner = useClientRuntime<Trpc>()
  const commandModules = useCommands<Trpc>()

  const {
    snooze: setSnooze,
    clearSnooze,
    hibernate: hibernateSession,
    resume: resurrectSession,
    markRead: markSessionRead,
    markUnread: markSessionUnread,
  } = commandModules.sessions
  const handoffSession = useSessionHandoff()
  const cloudHandoff = useCloudHandoff()
  const cloud = cloudHandoff(session)
  const { repos, machines, issue } = poolInputs
  const { guardedDelete, guardedEnd, guardedArchive } = useSessionGuard(undefined, undefined, [
    session,
  ])
  const handoffEnabled = useFeature('session-handoff')
  const now = useDeadlineNow(
    session.snoozedUntil && session.snoozedUntil !== 'forever'
      ? Date.parse(session.snoozedUntil)
      : undefined,
  )
  // The attached issue is part of the handoff gate: a session whose cwd drifted
  // onto the main checkout is still eligible via the issue's worktree (SP-3f7a).
  const [handoffOpen, setHandoffOpen] = useState(false)
  const targetsOpen = handoffEnabled && handoffOpen
  const readTargets = useCallback(
    (pool: import('@podium/client-graph').MobxPool) =>
      targetsOpen ? readMissionHandoffTargets(missionView(pool), session.sessionId) : undefined,
    [targetsOpen, session.sessionId],
  )
  const targets = useWorklistPoolProjection(readTargets, undefined)
  const repoViews = reposToViews(targets && targets !== LOADING ? targets.repos : repos)
  const cloudRefused = cloudHandoffRejection(session, repoViews, issue)
  const { blocker, candidates } = handoffAvailability(
    session,
    repoViews,
    targets && targets !== LOADING ? targets.machines : machines,
    issue,
  )

  const id = session.sessionId
  const snoozed = isSnoozed(session, now)
  const { canHibernate, canResume, canEnd, canDelete, canMarkRead, canMarkUnread } =
    sessionMenuEligibility(session)

  // The session's own pane narrates the move (HandoverPane), so this toast is for
  // the operator who is looking somewhere else: it names WHICH session landed
  // WHERE, and a failure names the target it never reached (the server rolls the
  // session back to where it was).
  // A `session.handoff` effect record (POD-6422); the hook tells how it ended.
  const handoff = (machineId: Placement, machineName: string, place?: CloudPlace): void => {
    handoffSession(
      id,
      machineId,
      { session: sessionDisplayName(session), machine: machineName },
      place,
    )
  }

  return (
    <ContextMenu anchor={anchor} onClose={onClose} label="Session actions">
      <ContextMenuHeading detail={sessionDisplayName(session)}>AGENT</ContextMenuHeading>
      <DropdownMenuItem onClick={onRename}>
        <Pencil size={14} aria-hidden="true" /> Rename
      </DropdownMenuItem>
      {/* Email-style read toggle (#138): mark a read session unread (or an unread
          one read) — mutually exclusive. Store actions are optimistic. */}
      {canMarkUnread && (
        <DropdownMenuItem onClick={() => void markSessionUnread(id)}>
          <Mail size={14} aria-hidden="true" /> Mark as unread
        </DropdownMenuItem>
      )}
      {canMarkRead && (
        <DropdownMenuItem onClick={() => void markSessionRead(id)}>
          <MailOpen size={14} aria-hidden="true" /> Mark as read
        </DropdownMenuItem>
      )}

      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>SNOOZE</DropdownMenuLabel>
        {snoozed ? (
          <DropdownMenuItem onClick={() => void clearSnooze(id)}>
            <AlarmClockOff size={14} aria-hidden="true" /> Un-snooze
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem onClick={() => void setSnooze(id, snoozeUntil1h(Date.now()))}>
              <AlarmClock size={14} aria-hidden="true" /> For 1 hour
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void setSnooze(id, snoozeUntilTomorrow5am(Date.now()))}
            >
              <AlarmClock size={14} aria-hidden="true" /> Until tomorrow
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void setSnooze(id, null)}>
              <AlarmClock size={14} aria-hidden="true" /> Until next message
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>MANAGE</DropdownMenuLabel>
        {canHibernate && (
          <DropdownMenuItem onClick={() => void hibernateSession(id)}>
            <Moon size={14} aria-hidden="true" /> Hibernate
          </DropdownMenuItem>
        )}
        {canResume && (
          <DropdownMenuItem onClick={() => void resurrectSession(id)}>
            <Play size={14} aria-hidden="true" /> Resume
          </DropdownMenuItem>
        )}
        {/* When enabled, a blocker disables handoff and says why inline; otherwise
          the submenu names every other repo machine (POD-821). */}
        {handoffEnabled &&
          (blocker ? (
            <DropdownMenuItem disabled description={handoffBlockerText(blocker, session.agentKind)}>
              <ArrowRightLeft size={14} aria-hidden="true" /> Handoff
            </DropdownMenuItem>
          ) : (
            <DropdownMenuSub onOpenChange={setHandoffOpen}>
              <DropdownMenuSubTrigger>
                <ArrowRightLeft size={14} aria-hidden="true" /> Handoff
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label="Handoff targets" className="min-w-[180px]">
                {cloud && (
                  <CloudHandoffItem
                    hint={cloud.hint}
                    refused={cloudRefused && handoffRejectionText(cloudRefused, session.agentKind)}
                    onSelect={(place) => handoff(CLOUD_PLACE, cloud.label, place)}
                  />
                )}
                {!cloud && candidates.length === 0 && (
                  <div className={MENU_EMPTY}>No other machine has this repo</div>
                )}
                {candidates.map(({ machine, rejection }) => (
                  <DropdownMenuItem
                    key={machine.id}
                    disabled={rejection !== undefined}
                    onClick={() => handoff(machine.id, machine.name)}
                  >
                    <span
                      className={cn(
                        'size-2 rounded-full',
                        rejection ? 'bg-muted-foreground' : 'bg-live',
                      )}
                      aria-hidden="true"
                    />
                    {machine.name}
                    {rejection && (
                      <span className={MENU_HINT}>
                        {handoffRejectionText(rejection, session.agentKind, machine)}
                      </span>
                    )}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
        {/* ARCHIVE IS GONE FROM THIS MENU (POD-1077), and only its escape hatch
          remains. Archiving a session was never filing — POD-108 made it park
          the process — so it was a third spelling of "stop the agent" sitting
          between Hibernate and Close, and the one that said least about what it
          did. The gesture itself is not lost: archiving the ISSUE cascades to
          every member session (#133), and the SP-6144 sweep archives stopped,
          read sessions on its own. What a menu must never do is strand a state,
          so an already-archived session still offers the way back. */}
        {session.archived && (
          <DropdownMenuItem onClick={() => void guardedArchive(id, false)}>
            <ArchiveRestore size={14} aria-hidden="true" /> Unarchive
          </DropdownMenuItem>
        )}
        {/* The two ways out, under a rule and named by what survives. Everything
          above this line is reversible; nothing below it is fully. */}
        {(canEnd || canDelete) && <DropdownMenuSeparator />}
        {canEnd && (
          <DropdownMenuItem onClick={() => void guardedEnd(id)}>
            <Square size={14} aria-hidden="true" /> End session
            <span className={MENU_HINT}>frees worktree</span>
          </DropdownMenuItem>
        )}
        {canDelete && (
          <DropdownMenuItem variant="destructive" onClick={() => void guardedDelete(id)}>
            <Trash2 size={14} aria-hidden="true" /> Delete session…
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
    </ContextMenu>
  )
}
