import type { StartIssueSession } from '@podium/client-core/spawn-agent'
import type { IssueUpdatePatch } from '@podium/commands'
import { issueWrites } from '@podium/commands/issues-synced'
import {
  asIssueId,
  asMachineId,
  DEFER_NEXT_MESSAGE,
  type IssueCloseReason,
  issueStatusIntent,
  type MachineId,
  snoozeUntil1h,
} from '@podium/model/browser'
import type { Trpc } from '@/app/trpc'
import type { Confirm } from '@/lib/hooks/use-confirm'
import { deferDateFromNow, describeCascade, toggleLabelAcross } from './issue-context-menu'
import type { IssueMenuConfig, IssueMenuData } from './issue-menu-config'
import { statusValue } from './issue-menu-config'

export interface IssueMenuCommandDeps {
  trpc: Trpc
  markIssueRead: (id: string) => Promise<unknown>
  markIssueUnread: (id: string) => Promise<unknown>
  /** Optimistic + outboxed (POD-781) — the store action, not `trpc.issues.update`.
   *  Passed in rather than reached for, like the two mark-read actions above, so
   *  this module stays a pure descriptor runner with no store dependency.
   *
   *  Typed against the CONTRACT's whole patch rather than the one key the archive
   *  toggle sends: the stage, priority and colour entries below are the same
   *  command and now ride this action too. */
  updateIssue: (id: string, patch: IssueUpdatePatch) => Promise<unknown>
  /** Pin or unpin it for me: my `pin` record (POD-6692), queued and painted at once. */
  setPinned: (kind: 'issue', id: string, pinned: boolean) => Promise<unknown>
  /** Optimistic + outboxed (POD-781): tombstones the issue AND its sessions. */
  deleteIssue: (id: string) => Promise<unknown>
  /** The four curation commands that are NOT `issues.update`, each optimistic +
   *  outboxed (POD-781): the row reaches the Closed fold, the snooze, the
   *  unsnooze and the label change all paint on the press. */
  closeIssue: (id: string, reason?: string) => Promise<unknown>
  deferIssue: (id: string, until: string | null) => Promise<unknown>
  undeferIssue: (id: string) => Promise<unknown>
  setIssueLabels: (id: string, labels: string[]) => Promise<unknown>
  /** Optimistic + outboxed (POD-781): the undo of a delete. A delete still in the
   *  queue collapses against it rather than round-tripping out and back. */
  restoreIssue: (id: string) => Promise<unknown>
  /** Start a session on the issue as its effect record (POD-6526): painted on
   *  the press, told once if it fails. Resolves once it is durably queued. */
  startIssueSession: StartIssueSession
  setOpenIssueId: (id: string) => void
  setView: (view: 'issues') => void
  handoff?: (machineId: MachineId) => void
  confirm: Confirm
  /** Hand the close back to the host so it can raise `IssueCloseDialog` first
   *  (POD-1114). Closing is the one command in this tree whose guard is not a
   *  sentence — it lists what is still unresolved and is read, not acknowledged
   *  — so the runner cannot own it the way it owns the archive/delete confirms.
   *
   *  Optional: the runner stays
   *  usable by a host with no dialog mounted, which closes directly. A host that
   *  CAN mount one passes this, and the palette does — that omission was the bug
   *  (POD-1113 put the guard in `IssueContextMenu`, which the palette bypasses).
   *
   *  Note the arm this rides is single-issue by construction: the status
   *  submenu's terminal options are disabled unless the selection is one open
   *  task, so the host has exactly one issue to raise the dialog for. */
  requestClose?: (reason: IssueCloseReason) => void
}

/**
 * THE TOGGLE, not the dismiss (POD-781). `issues.archive` is one-way, so
 * the menu's archive/unarchive pair has always gone through the patch —
 * two commands for one word, and both are outboxed now.
 *
 * Same question, same words as the context menu (POD-1077): the palette
 * and the menu run the SAME action, so a confirm that named sub-tasks
 * here and agents there would make the consequence look route-dependent.
 * Both sentences come from `describeCascade`.
 */
async function archiveOrRestore(data: IssueMenuData, deps: IssueMenuCommandDeps): Promise<unknown> {
  const { id, archived, childCount, sessionsUnknown, memberSessionIds } = data.first
  const sessionCount = new Set(memberSessionIds ?? []).size
  if (!archived && (childCount > 0 || sessionCount > 0)) {
    const ok = await deps.confirm({
      title: 'Archive this task?',
      description: `${describeCascade(1 + childCount, sessionCount, sessionsUnknown === true)} They leave active views, and any running agents are stopped. Unarchiving brings the task back but does not restart them.`,
      confirmLabel: 'Archive',
    })
    if (!ok) return
  }
  return deps.updateIssue(id, { archived: !archived })
}

/** Execute one descriptor from the shared tree for the command-palette host. */
export function runIssueMenuCommand(
  data: IssueMenuData,
  entry: IssueMenuConfig,
  value: string | undefined,
  deps: IssueMenuCommandDeps,
): undefined | Promise<unknown> {
  const id = data.first.id
  if (entry.kind === 'action') {
    switch (entry.id) {
      case 'open':
        deps.setOpenIssueId(id)
        deps.setView('issues')
        return
      case 'start':
        return deps.startIssueSession({ issueId: asIssueId(id), mode: 'begin' }).settled
      case 'rename':
        return
      case 'markUnread':
        return deps.markIssueUnread(id)
      case 'markRead':
        return deps.markIssueRead(id)
      case 'pin':
        return deps.setPinned('issue', id, !data.first.pinned)
      case 'archive':
        return archiveOrRestore(data, deps)
      case 'restore':
        return deps.restoreIssue(id)
      case 'delete': {
        const count = data.issues.length
        const sessions = new Set(data.issues.flatMap((issue) => issue.memberSessionIds ?? []))
        const unknown = data.issues.some((issue) => issue.sessionsUnknown === true)
        return deps
          .confirm({
            title: `Delete ${count === 1 ? 'this task' : `${count} tasks`}?`,
            description: `${describeCascade(count, sessions.size, unknown)} Tasks and sessions can be restored; running agents will be stopped.`,
            confirmLabel: 'Delete',
          })
          .then((ok) =>
            ok ? Promise.all(data.issues.map((issue) => deps.deleteIssue(issue.id))) : undefined,
          )
      }
    }
  }

  if (value === undefined) return
  switch (entry.id) {
    case 'status': {
      // The lane arm bulk-applies across the selection, exactly as "Set stage"
      // did; the close arm is single-issue by construction (the option is
      // disabled unless the selection is one open task).
      const status = statusValue(value)
      if (!status) return
      const intent = issueStatusIntent(status)
      if (!intent) return
      if (intent.kind === 'close') {
        if (deps.requestClose) {
          deps.requestClose(intent.reason)
          return
        }
        return deps.closeIssue(id, intent.reason)
      }
      return Promise.all(
        data.issues.map((issue) => deps.updateIssue(issue.id, { stage: intent.stage })),
      )
    }
    case 'priority': {
      const priority = Number(value)
      if (!Number.isInteger(priority) || priority < 0 || priority > 4) return
      return Promise.all(data.issues.map((issue) => deps.updateIssue(issue.id, { priority })))
    }
    case 'agent':
      // One more agent, or the first when the issue was never started.
      return deps.startIssueSession({
        issueId: asIssueId(id),
        ...(value ? { agentKind: value } : {}),
      }).settled
    case 'labels':
      return Promise.all(
        toggleLabelAcross(data.issues, value).map((patch) =>
          deps.setIssueLabels(patch.id, patch.labels),
        ),
      )
    case 'handoff':
      deps.handoff?.(asMachineId(value))
      return
    case 'defer':
      if (value === 'hour') return deps.deferIssue(id, snoozeUntil1h(Date.now()))
      if (value === 'tomorrow') return deps.deferIssue(id, deferDateFromNow(Date.now(), 1))
      if (value === 'week') return deps.deferIssue(id, deferDateFromNow(Date.now(), 7))
      if (value === 'next-message') return deps.deferIssue(id, DEFER_NEXT_MESSAGE)
      if (value === 'undefer') return deps.undeferIssue(id)
      return
    case 'duplicate':
      return issueWrites(deps.trpc).duplicate.mutate({ id, canonicalId: value })
  }
}
