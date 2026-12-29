/**
 * AUTO-FIX OF A TASK'S PULL REQUEST: when its checks fail, the task's agent is asked to fix them.
 *
 * A member turns it on per task (`issues.setPullAutoFix`); it is off until then. The task's machine
 * watches the pull request (`pulls` of the `git-watched-refs` setting) and reports `pullOutcome`
 * once the checks of a commit are over. The server runs no timer for it.
 *
 * What a report does, in its transaction:
 * - `failing`: one message to the task under an id derived from the switch-on and the commit, so a
 *   commit is sent once whatever is reported again. It acts for the member who turned auto-fix on,
 *   whose rights are checked here and again when it is delivered.
 * - {@link PULL_AUTO_FIX_TRIES} failed commits in a row are sent; the next one stops it, and the
 *   task page says so. `passing` starts the count again.
 * - `ended` (merged or closed) turns it off. Nothing else about the task changes.
 *
 * Only failing checks start it. Anybody may comment on a public repository, so a comment reaches an
 * agent only when a person sends it.
 */
import {
  actorSystem,
  failedChecksMessage,
  type IssueId,
  isIssueClosed,
  type MachineId,
  PULL_AUTO_FIX_TRIES,
  type PullAutoFix,
  parseGitHubItemUrl,
  type UserId,
} from '@podium/model'
import type { PullOutcomeReport, WatchedPull } from '@podium/protocol/daemon'
import { derivedMessageId } from '../../message-ids'
import type { IssueRow, SessionStore } from '../../store'
import type { MessageDeliveryService } from '../messages/service'
import type { MessageWriter } from '../messages/writer'

/** The open tasks of `machineId` with a pull request on GitHub, out of its live ones. */
export function tasksWithPulls(rows: readonly IssueRow[], machineId: MachineId) {
  return rows.flatMap((row) =>
    row.prUrl &&
    row.machineId === machineId &&
    !isIssueClosed(row) &&
    parseGitHubItemUrl(row.prUrl)?.kind === 'pull'
      ? [{ ...row, prUrl: row.prUrl }]
      : [],
  )
}

/** The pull requests to watch, in a fixed order: with auto-fix on, or `monitored`: task to since when. */
export function watchedPulls(
  tasks: ReturnType<typeof tasksWithPulls>,
  monitored: ReadonlyMap<string, string>,
): WatchedPull[] {
  return tasks
    .flatMap((row) => {
      const fix = row.prAutoFix
      const since = fix && !fix.stopped ? fix.since : monitored.get(row.id)
      if (since === undefined) return []
      return { issueId: row.id, repoPath: row.repoPath, url: row.prUrl, since }
    })
    .sort((a, b) => (a.issueId < b.issueId ? -1 : a.issueId > b.issueId ? 1 : 0))
}

/** What auto-fix becomes after a report, and whether the failure goes to the agent. */
export function afterOutcome(
  fix: PullAutoFix,
  report: Pick<PullOutcomeReport, 'outcome' | 'commit' | 'branch' | 'fromFork'>,
  issueBranch: string | null,
): { readonly fix: PullAutoFix | null; readonly send: boolean } {
  if (report.outcome === 'ended') return { fix: null, send: false }
  // The agent works on the task's branch: a fix pushed there would never reach this pull request.
  if (report.fromFork || report.branch !== issueBranch) {
    return { fix: { ...fix, stopped: 'branch' }, send: false }
  }
  if (report.outcome === 'passing') return { fix: { ...fix, tries: 0 }, send: false }
  if (report.commit === fix.sentCommit) return { fix, send: false }
  if (fix.tries >= PULL_AUTO_FIX_TRIES) return { fix: { ...fix, stopped: 'tries' }, send: false }
  return { fix: { ...fix, tries: fix.tries + 1, sentCommit: report.commit }, send: true }
}

export interface PullAutoFixerDeps {
  readonly store: Pick<SessionStore, 'issues'>
  readonly messages: Pick<MessageDeliveryService, 'sendInTransaction'>
  readonly writer: MessageWriter
  readonly save: (issueId: IssueId, fix: PullAutoFix | null) => Promise<unknown>
  readonly mayUseMachine: (member: UserId, machineId: MachineId) => Promise<boolean>
}

export class PullAutoFixer {
  constructor(private readonly deps: PullAutoFixerDeps) {}

  /** A `pullOutcome` report, in the batch's transaction. */
  async apply(machineId: MachineId, report: PullOutcomeReport): Promise<void> {
    const issue = await this.deps.store.issues.getIssue(report.issueId as IssueId)
    const fix = issue?.prAutoFix
    // A report about a switch-on that is over, or about a pull request the task no longer has.
    if (!issue || !fix || fix.stopped || fix.since !== report.since) return
    if (issue.machineId !== machineId || issue.prUrl !== report.url) return
    if (issue.deletedAt || issue.archived || isIssueClosed(issue)) return
    const next = (await this.deps.mayUseMachine(fix.by, machineId))
      ? afterOutcome(fix, report, issue.branch)
      : { fix: null, send: false }
    if (JSON.stringify(next.fix) !== JSON.stringify(fix)) await this.deps.save(issue.id, next.fix)
    if (!next.send) return
    await this.deps.messages.sendInTransaction(
      this.deps.writer,
      {
        kind: 'operator',
        attribution: { actor: actorSystem('pull-request-checks'), onBehalfOf: fix.by },
        delegationRef: null,
      },
      {
        messageId: derivedMessageId(
          `pull-auto-fix\u0000${issue.id}\u0000${fix.since}\u0000${report.commit}`,
        ),
        to: { kind: 'issue', id: issue.id },
        kind: 'message',
        urgency: 'next-turn',
        lifecycle: 'wake',
        body: failedChecksMessage(report, report.checks),
      },
    )
  }
}
