/**
 * THE PULL REQUESTS THAT MONITORS ASK ABOUT (POD-221). A machine looks at a pull request only while
 * something wants to know, since each look is a `gh` call: `git-watched-refs` names those of the
 * tasks found here beside the ones with auto-fix on (`../issues/git-ref-watch.ts`). What it reports
 * becomes a job of the git family.
 */
import {
  asIssueId,
  asSessionId,
  type IssueId,
  type MachineId,
  monitorEventNames,
  monitorMatches,
} from '@podium/model'
import type { PullOutcomeReport } from '@podium/protocol/daemon'
import type { IssueRow, SessionStore, Subscription } from '../../store'
import { scheduleGitHappened } from './git-job-refs'
import { canBeTold } from './subscriber'

/** What only a look at GitHub can tell. `opened` is not here: the task's own link says it. */
const LOOKED_FOR = [
  ...['merged', 'closed', 'ended'].map((change) => ({
    event: 'pr.changed',
    facts: { name: '', change },
  })),
  ...['passing', 'failing'].map((outcome) => ({
    event: 'ci.changed',
    facts: { name: '', outcome },
  })),
]

/** The names a monitor that needs such a look may have. */
export const PULL_LOOK_EVENTS: readonly string[] = [
  ...new Set(LOOKED_FOR.flatMap(({ event, facts }) => monitorEventNames(event, facts))),
]

type Reads = Pick<SessionStore, 'events' | 'issues' | 'sessions'>

/** Whether anybody asks at all: at most three indexed reads. */
async function anybodyAsks({ events }: Pick<Reads, 'events'>): Promise<boolean> {
  for (const source of ['issue', 'relationship', 'mine'] as const)
    if (await events.hasSubscriptionOn(source, PULL_LOOK_EVENTS)) return true
  return false
}

/** Which of these tasks have a monitor that is on and needs a look at their pull request. */
export async function tasksWithPullMonitors(
  store: Reads,
  tasks: readonly Pick<IssueRow, 'id' | 'ownerUserId'>[],
  now: number,
): Promise<ReadonlySet<IssueId>> {
  const found = new Set<IssueId>()
  if (tasks.length === 0 || !(await anybodyAsks(store))) return found
  const ids = tasks.map((task) => asIssueId(task.id))
  const parents = new Map<string, IssueId | null>(
    (await store.issues.listIssueAncestorEdges(ids)).map((edge) => [edge.id, edge.parentId]),
  )
  const ancestorsOf = (id: IssueId): IssueId[] => {
    const out: IssueId[] = []
    for (let at = parents.get(id); at && !out.includes(at); at = parents.get(at)) out.push(at)
    return out
  }
  const ancestors = new Map(ids.map((id) => [id, ancestorsOf(id)]))
  const monitors = (
    await store.events.listMatchingSubscriptions({
      events: PULL_LOOK_EVENTS,
      sources: tasks.flatMap((task) => [task.id, ...(task.ownerUserId ? [task.ownerUserId] : [])]),
      anchorIssueIds: [...ancestors.values()].flat(),
    })
  ).filter(
    (monitor) =>
      !(monitor.expiresAt && Date.parse(monitor.expiresAt) <= now) &&
      LOOKED_FOR.some((occurrence) => monitorMatches(monitor, occurrence)),
  )
  const sessions = await store.sessions.getSessions([
    ...new Set(
      monitors.flatMap((m) =>
        m.subscriberKind === 'session' ? [asSessionId(m.subscriberId)] : [],
      ),
    ),
  ])
  for (const monitor of monitors) {
    let anchor: string | null | undefined = monitor.subscriberId
    if (monitor.subscriberKind === 'session') {
      const session = sessions.get(asSessionId(monitor.subscriberId))
      // An ended session's monitors are off until it runs again.
      if (!session || session.deletedAt || !canBeTold(session)) continue
      anchor = session.issueId
    }
    for (const task of tasks)
      if (watches(monitor, task, anchor, ancestors.get(asIssueId(task.id)) ?? []))
        found.add(asIssueId(task.id))
  }
  return found
}

/** The same answer as the engine's match, for the three sources these events take. */
function watches(
  monitor: Subscription,
  task: Pick<IssueRow, 'id' | 'ownerUserId'>,
  anchor: string | null | undefined,
  ancestors: readonly string[],
): boolean {
  if (monitor.sourceKind === 'issue') return monitor.sourceRef === task.id
  if (monitor.sourceKind === 'mine') return monitor.sourceRef === task.ownerUserId
  if (monitor.sourceKind !== 'relationship' || !anchor) return false
  return monitor.sourceRef === 'my-children'
    ? ancestors[0] === anchor
    : monitor.sourceRef === 'my-subtree' && ancestors.includes(anchor)
}

/** How many failed checks a notice names. */
const FAILED_NAMED = 5

/** A `pullOutcome` report, in the batch's transaction: a job tells the monitors, if there are any. */
export async function pullReported(
  store: SessionStore,
  machineId: MachineId,
  report: PullOutcomeReport,
): Promise<void> {
  if (!(await anybodyAsks(store))) return
  const issue = await store.issues.getIssue(asIssueId(report.issueId))
  // Another machine's task, or a pull request the task no longer has.
  if (!issue || issue.deletedAt || issue.machineId !== machineId || issue.prUrl !== report.url)
    return
  await scheduleGitHappened(store, {
    what: 'pull',
    issueId: asIssueId(issue.id),
    url: report.url,
    since: report.since,
    outcome: report.outcome,
    commit: report.commit,
    ...(report.stands ? { stands: report.stands } : {}),
    failed: report.checks.slice(0, FAILED_NAMED).map((check) => check.name.slice(0, 60)),
  })
}
