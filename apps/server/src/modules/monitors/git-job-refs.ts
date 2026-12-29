/**
 * THE GIT FAMILY'S JOBS (POD-159), as the store schedules them. Branch tips and locks are no synced
 * records, so no reaction sees them: the repository write that changes one saves the job in its own
 * transaction (docs/agents/server-data.md, "Writes that bypass the write path").
 */
import { createHash } from 'node:crypto'
import {
  asIssueId,
  asMachineId,
  asRepoId,
  asSessionId,
  type RepoId,
  type WorkspaceId,
} from '@podium/model'
import { PullOutcomeReport } from '@podium/protocol/daemon'
import { z } from 'zod'
import type { StoreDatabase } from '../../store'
import type { EventsRepository } from '../../store/events'
import { type JobKindRef, NO_PAYLOAD } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'

export interface GitJobScope {
  readonly database: StoreDatabase
  readonly workspaceId: WorkspaceId
  readonly events: Pick<EventsRepository, 'hasSubscriptionOn' | 'listMatchingSubscriptions'>
}

/** Without a monitor on this event no job is saved: a move costs one indexed read. */
export const watchesBranches = async ({ events }: Pick<GitJobScope, 'events'>): Promise<boolean> =>
  await events.hasSubscriptionOn('repo', ['branch.moved'])

/** The same, for the locks of one repository. */
export const watchesLocks = async (
  { events }: Pick<GitJobScope, 'events'>,
  repoId: RepoId,
): Promise<boolean> =>
  (
    await events.listMatchingSubscriptions({
      events: ['lock.freed'],
      sources: [repoId],
      anchorIssueIds: [],
    })
  ).length > 0

/** A watched branch of one machine's checkout points at another commit. */
export const BranchMove = z.object({
  what: z.literal('branch'),
  machineId: z.string().transform(asMachineId),
  repoPath: z.string(),
  branch: z.string(),
  tip: z.string(),
  at: z.string(),
})
export type BranchMove = z.infer<typeof BranchMove>

/** A lock has no holder any more. */
export const LockFreed = z.object({
  what: z.literal('lock'),
  repoId: z.string().transform(asRepoId),
  lock: z.string(),
  /** Names the lease that ended. */
  acquiredAt: z.string(),
  at: z.string(),
  /** Its time ran out; nobody released it. */
  expired: z.boolean(),
  /** The session that let it go. */
  bySessionId: z.string().transform(asSessionId).optional(),
})
export type LockFreed = z.infer<typeof LockFreed>

/** A machine says how the pull request of a task stands (`watched-pulls.ts`). */
export const PullSeen = PullOutcomeReport.pick({
  url: true,
  since: true,
  outcome: true,
  commit: true,
  stands: true,
}).extend({
  what: z.literal('pull'),
  issueId: z.string().transform(asIssueId),
  /** The names of the first failed checks. */
  failed: z.array(z.string()),
})
export type PullSeen = z.infer<typeof PullSeen>

const GitHappened = z.discriminatedUnion('what', [BranchMove, LockFreed, PullSeen])
export type GitHappened = z.infer<typeof GitHappened>

/** Tells the monitors of one of these. One row for each, so none is lost in a burst. */
export const MONITOR_GIT_JOB: JobKindRef<GitHappened> = {
  kind: 'monitors.git',
  lane: 'worker',
  payload: GitHappened,
}

/** Looks at a lock when its time is up: an expired one stays in the table until somebody asks for it. */
export const MONITOR_LOCK_EXPIRY_JOB: JobKindRef<undefined> = {
  kind: 'monitors.lock-expiry',
  lane: 'worker',
  payload: NO_PAYLOAD,
}

/** One row per lock. `IMPLIED_JOB_CASES` builds the same key in SQL. */
export const lockExpiryKey = (repoId: RepoId, name: string): string => `${repoId}:${name}`

export function lockOfExpiryKey(key: string): { readonly repoId: RepoId; readonly name: string } {
  const at = key.indexOf(':')
  return { repoId: asRepoId(key.slice(0, at)), name: key.slice(at + 1) }
}

/** What a lease that is over says of itself. */
export function leaseEnded(
  lease: {
    readonly repoId: RepoId
    readonly name: string
    /** A session, a sentinel that is none, or nobody: the operator. */
    readonly holderSessionId: string | null
    readonly acquiredAt: string
    readonly expiresAt: string
  },
  now: number,
): LockFreed {
  const expired = Date.parse(lease.expiresAt) <= now
  return {
    what: 'lock',
    repoId: lease.repoId,
    lock: lease.name,
    acquiredAt: lease.acquiredAt,
    at: expired ? lease.expiresAt : new Date(now).toISOString(),
    expired,
    ...(!expired && lease.holderSessionId
      ? { bySessionId: asSessionId(lease.holderSessionId) }
      : {}),
  }
}

export async function scheduleGitHappened(scope: GitJobScope, payload: GitHappened): Promise<void> {
  await scheduleJob(scope.database, MONITOR_GIT_JOB, {
    workspaceId: scope.workspaceId,
    key: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    payload,
  })
}

export async function scheduleLockExpiry(
  scope: Pick<GitJobScope, 'database' | 'workspaceId'>,
  lock: { readonly repoId: RepoId; readonly name: string; readonly expiresAt: string },
): Promise<void> {
  await scheduleJob(scope.database, MONITOR_LOCK_EXPIRY_JOB, {
    workspaceId: scope.workspaceId,
    key: lockExpiryKey(lock.repoId, lock.name),
    payload: undefined,
    due: { at: Date.parse(lock.expiresAt) },
  })
}
