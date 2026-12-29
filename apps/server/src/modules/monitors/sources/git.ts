/**
 * THE GIT FAMILY (POD-159): a moved branch, a landed task, a finished test run, a freed lock and a
 * pull request. A landing, a test run and an opened pull request are read from the task's saved
 * records, which the reactions in `../reactions.ts` ask for here. The rest comes from the jobs that
 * are saved with a write or a machine's report (`../git-job-refs.ts`, run by `../git-jobs.ts`).
 */
import {
  asIssueId,
  asRepoId,
  machinePathBasename,
  monitorMatches,
  parseGitHubItemUrl,
} from '@podium/model'
import type { SessionStore } from '../../../store'
import { type BranchMove, type LockFreed, type PullSeen, scheduleLockExpiry } from '../git-job-refs'
import type { MonitorOccurrence, MonitorSource } from '../occurrence'
import { placesOf, type SubscriberReads } from '../subscriber'

/** A result saved long before it is read was copied in (an import), not made now. */
const NEW_FOR_MS = 60 * 60_000
/** Kept notices make a repeat harmless; an expired lock can lie in the table longer than they do. */
const LOCK_NEWS_MS = 24 * 60 * 60_000

export const gitSource: MonitorSource = {
  family: 'git',
  // Leases taken before anybody watched have no job for their end.
  started: async (store, monitor) => {
    if (monitor.event !== 'lock.freed') return
    for (const lock of await store.locks.listLocks(asRepoId(monitor.sourceRef)))
      if (Date.parse(lock.expiresAt) > Date.now()) await scheduleLockExpiry(store, lock)
  },
}

const short = (commit: string): string => commit.slice(0, 10)

/** The landing of this task. */
export async function landedOf(
  store: SessionStore,
  recordId: string,
): Promise<MonitorOccurrence | undefined> {
  const issue = await store.issues.getIssue(asIssueId(recordId))
  if (!issue?.landedAt || issue.deletedAt) return undefined
  return {
    event: 'issue.landed',
    key: `landed:${issue.id}:${issue.landedAt}`,
    at: issue.landedAt,
    issueId: asIssueId(issue.id),
    ...(issue.repoId ? { places: [issue.repoId] } : {}),
    facts: {
      ...(issue.parentBranch ? { branch: issue.parentBranch } : {}),
      ...(issue.landedSha ? { commit: short(issue.landedSha) } : {}),
    },
  }
}

/** The pull request this task was given: Podium saves the link when it has opened one. */
export async function openedOf(
  store: SessionStore,
  recordId: string,
): Promise<MonitorOccurrence | undefined> {
  const issue = await store.issues.getIssue(asIssueId(recordId))
  if (!issue?.prUrl || issue.deletedAt || parseGitHubItemUrl(issue.prUrl)?.kind !== 'pull')
    return undefined
  return {
    event: 'pr.changed',
    key: `pull:${issue.id}:${issue.prUrl}:opened`,
    at: issue.updatedAt,
    issueId: asIssueId(issue.id),
    facts: { change: 'opened', url: issue.prUrl },
  }
}

/** GitHub's clock and ours differ, and a new monitor reaches the machine some seconds later. */
const WATCH_SLACK_MS = 60_000

/**
 * What a machine saw of a pull request. Its first look at one also finds what was so before anybody
 * watched: that is no news. An older daemon does not say since when it is so, and is believed; nor
 * does it say how a pull request ended, and then the notice does not either.
 */
export function pullOf(seen: PullSeen): MonitorOccurrence | undefined {
  const { issueId, url, outcome, commit, stands } = seen
  const since = stands?.at
  if (since && Date.parse(since) < Date.parse(seen.since) - WATCH_SLACK_MS) return undefined
  const about = { at: since ?? new Date().toISOString(), issueId }
  if (outcome === 'ended') {
    const change = stands && stands.state !== 'open' ? stands.state : 'ended'
    return {
      event: 'pr.changed',
      key: `pull:${issueId}:${url}:${change}:${since ?? commit}`,
      ...about,
      facts: { change, url },
    }
  }
  return {
    event: 'ci.changed',
    key: `checks:${issueId}:${url}:${commit}:${outcome}:${since ?? ''}`,
    ...about,
    facts: {
      outcome,
      url,
      ...(outcome === 'failing' && seen.failed.length ? { failed: seen.failed.join(', ') } : {}),
    },
  }
}

/** The last test run of this task. The session that asked for it is told too: it waits for the end. */
export async function testsOf(
  store: SessionStore,
  recordId: string,
): Promise<MonitorOccurrence | undefined> {
  const state = await store.issues.tests.get(recordId)
  if (!state?.run || Date.now() - Date.parse(state.updatedAt) > NEW_FOR_MS) return undefined
  const { run } = state
  return {
    event: 'issue.tests',
    key: `tests:${state.id}:${run.id}`,
    at: run.endedAt,
    issueId: state.id,
    facts: {
      outcome: run.outcome,
      ...(run.incomplete ? { why: run.incomplete.replaceAll('-', ' ') } : {}),
      ...(run.counts ? { counts: `${run.counts.failed} failed, ${run.counts.passed} passed` } : {}),
    },
  }
}

/**
 * A moved branch, for each monitor whose subscriber works in that repository ON THAT MACHINE. The
 * same branch of another machine's checkout is another branch, and may be another member's: so the
 * monitors are named here, one by one, and a match of the repository alone tells nobody.
 */
export async function movedOf(
  reads: SubscriberReads,
  move: BranchMove,
  key: string,
): Promise<MonitorOccurrence[]> {
  const { store } = reads
  const { machineId, repoPath, branch, tip, at } = move
  const repo = await store.repos.resolveRepoIdForPath(repoPath, machineId)
  const event = 'branch.moved'
  const facts = {
    name: `Branch ${branch} of ${machinePathBasename(repoPath) || repoPath}`,
    branch,
    commit: short(tip),
  }
  const monitors = await store.events.listMatchingSubscriptions({
    events: [event],
    sources: [repo],
    anchorIssueIds: [],
  })
  const here = new Map<string, boolean>()
  const out: MonitorOccurrence[] = []
  for (const monitor of monitors) {
    if (!monitorMatches(monitor, { event, facts })) continue
    const id = monitor.subscriberId
    if (!here.has(id)) {
      const own = await placesOf(reads, { kind: monitor.subscriberKind, id })
      here.set(id, own.repo === repo && own.machine === machineId)
    }
    if (here.get(id)) out.push({ event, key: `branch:${key}`, at, monitorId: monitor.id, facts })
  }
  return out
}

/** A freed lock. One lease ends once, however it is learned: by a release, its expiry or a sweep. */
export function freedOf(freed: LockFreed): MonitorOccurrence | undefined {
  if (Date.now() - Date.parse(freed.at) > LOCK_NEWS_MS) return undefined
  return {
    event: 'lock.freed',
    key: `lock:${freed.repoId}:${freed.lock}:${freed.acquiredAt}`,
    at: freed.at,
    places: [freed.repoId],
    facts: {
      name: `Lock ${freed.lock}`,
      lock: freed.lock,
      ...(freed.expired ? { why: 'its time ran out' } : {}),
    },
    ...(freed.bySessionId ? { causedBySessionId: freed.bySessionId } : {}),
  }
}
