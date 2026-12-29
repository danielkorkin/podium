/**
 * WHAT THE ISSUE PAGE SAYS ABOUT ITS MACHINE COMMANDS (POD-8015), AS DATA.
 *
 * A machine command about the issue (a worktree removal) has an effect record, and the record
 * has its words (`EffectModel.statusText`, from the kind's declaration). This turns the issue's
 * records into the strip's rows, and says whether the page offers "Remove worktree": a closed
 * issue with its own worktree (not the repository's folder), and no removal already on its way.
 */

import type { ProjectCommandsReview } from '@podium/protocol'
import {
  type CommandStatusText,
  type CommandStatusTone,
  worktreeFreeStatus,
  worktreeRemoveStatus,
} from '@podium/protocol/command-status'

/** What the view model reads of one effect record. */
export interface CommandRecordLike {
  readonly id: string
  readonly kind: string
  readonly inFlight: boolean
  readonly canCancel: boolean
  /** The cancel's words; "Cancel" when absent. */
  readonly cancelLabel?: string
  readonly cancelling: boolean
  /** It stopped on a conflict, and no agent has it. */
  readonly canResolveConflict?: boolean
  /** The session the conflict was handed to, and its name when this person can see it. */
  readonly conflictSessionId?: string | undefined
  readonly conflictSessionName?: string | undefined
  readonly statusText: CommandStatusText | undefined
  /** A project setup that did not finish (POD-18): look at its commands, or try again. */
  readonly setupOffer?: 'review' | 'retry'
  readonly reviewToApprove?: ProjectCommandsReview
}

/** What the view model reads of the issue. */
export interface CommandStripIssue {
  readonly closed: boolean
  readonly deleted: boolean
  readonly worktreePath: string | null
  /** The repository's own folder, which is never removed. */
  readonly repoPath: string
}

export interface CommandStripRow {
  readonly id: string
  readonly title: string
  readonly line: string
  readonly tone: CommandStatusTone
  /** A sentence under the line, said where the row is shown (a session's pane). */
  readonly note?: string
  /** More lines to act on (the files with changes). */
  readonly detail: readonly string[] | undefined
  /** Cancel is offered: the kind allows it now, and nobody asked yet. */
  readonly canCancel: boolean
  /** Its words: "Cancel", or "Stop waiting" for a started save its machine may still finish. */
  readonly cancelLabel: string
  /** Another try of a project setup, while the issue has its worktree. */
  readonly canRetry: boolean
  /** The commands to show for approval, while the issue has its worktree. */
  readonly review: ProjectCommandsReview | undefined
  /** Ended: the row can be put away. */
  readonly canDismiss: boolean
  /** "Resolve with agent" is offered: the task is open and its worktree is there. */
  readonly canResolve: boolean
  /** Who has the conflict: `title` and a way there only for a session this person can see. */
  readonly handedTo: { readonly sessionId: string; readonly title: string | undefined } | undefined
}

export interface CommandStripView {
  readonly rows: readonly CommandStripRow[]
  /** "Remove worktree": absent when it does not apply; `busy` while one is on its way. */
  readonly removeWorktree: 'offer' | 'busy' | undefined
}

export function commandStripView(
  issue: CommandStripIssue | undefined,
  commands: readonly CommandRecordLike[],
): CommandStripView {
  const rows: CommandStripRow[] = []
  const hasWorktree = issue !== undefined && !issue.deleted && issue.worktreePath !== null
  for (const record of commands) {
    const text = record.statusText
    if (text === undefined) continue
    rows.push({
      id: record.id,
      title: text.title,
      line: text.line,
      tone: text.tone,
      detail: text.detail,
      canCancel: record.canCancel,
      cancelLabel: record.cancelLabel ?? 'Cancel',
      canRetry: hasWorktree && record.setupOffer === 'retry',
      review: hasWorktree && record.setupOffer === 'review' ? record.reviewToApprove : undefined,
      canDismiss: !record.inFlight,
      canResolve:
        record.canResolveConflict === true &&
        issue !== undefined &&
        !issue.closed &&
        !issue.deleted &&
        issue.worktreePath !== null,
      handedTo:
        record.conflictSessionId === undefined
          ? undefined
          : {
              sessionId: record.conflictSessionId,
              title: record.conflictSessionName,
            },
    })
  }
  const applies =
    issue?.closed &&
    !issue.deleted &&
    issue.worktreePath !== null &&
    issue.worktreePath !== issue.repoPath
  const removing = commands.some(
    (record) =>
      (record.kind === worktreeFreeStatus.kind || record.kind === worktreeRemoveStatus.kind) &&
      record.inFlight,
  )
  return {
    rows,
    removeWorktree: applies ? (removing ? 'busy' : 'offer') : undefined,
  }
}
