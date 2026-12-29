/** WHO A MONITOR TELLS (POD-155): a session, or a task through the sessions on it. */
import { asIssueId, asSessionId, type IssueId, type SessionId } from '@podium/model'
import type { IssueRow, SessionStore, Subscription } from '../../store'
import type { SessionFacts } from '../sessions/facts'
import { loginRef } from './login-ref'
import type { MonitorSubscriber } from './rights'

export interface SubscriberReads {
  readonly store: SessionStore
  sessionsByIds(ids: readonly SessionId[]): Promise<readonly SessionFacts[]>
  /** Every session on a task, running or not. */
  sessionsOnIssue(worktreePath: string | null, id: IssueId): Promise<readonly SessionFacts[]>
  issue(id: IssueId): Promise<IssueRow | null>
}

/** A session that can still be told something. An ended one keeps its monitors for a restart. */
export const canBeTold = (s: {
  readonly agentKind: string
  readonly archived?: boolean
  readonly status: string
}): boolean => s.agentKind !== 'shell' && !s.archived && s.status !== 'exited'

/** The repo, machine and plan a subscriber uses, by the source kind that names each. */
export async function placesOf(
  reads: SubscriberReads,
  subscriber: { readonly kind: 'session' | 'issue'; readonly id: string },
): Promise<{ repo?: string; machine?: string; plan?: string }> {
  if (subscriber.kind === 'issue') {
    const issue = await reads.issue(asIssueId(subscriber.id))
    return {
      ...(issue?.repoId ? { repo: issue.repoId } : {}),
      ...(issue?.machineId ? { machine: issue.machineId } : {}),
    }
  }
  const [session] = await reads.sessionsByIds([asSessionId(subscriber.id)])
  if (!session) return {}
  // A session on no credential uses the machine's own sign-in, which older rows call `native:…`.
  const account = session.credentialId ?? session.accountId
  const plan =
    account && !account.startsWith('native:')
      ? account
      : session.agentKind === 'shell'
        ? undefined
        : loginRef(session.machineId, session.agentKind)
  return {
    repo: await reads.store.repos.resolveRepoIdForPath(session.cwd, session.machineId),
    machine: session.machineId,
    ...(plan ? { plan } : {}),
  }
}

export interface ResolvedSubscriber extends MonitorSubscriber {
  /** The session, or the sessions on the task that belong to its assignee. */
  readonly sessions: readonly SessionFacts[]
  readonly coordinatorSessionId?: SessionId | undefined
}

/** `undefined` when the session or task is gone. */
export async function resolveSubscriber(
  reads: SubscriberReads,
  sub: Pick<Subscription, 'subscriberKind' | 'subscriberId'>,
): Promise<ResolvedSubscriber | undefined> {
  const { subscriberKind: kind, subscriberId: id } = sub
  const places = async () => Object.values(await placesOf(reads, { kind, id }))
  if (kind === 'session') {
    const [session] = await reads.sessionsByIds([asSessionId(id)])
    return session && { userId: session.ownerUserId, places, sessions: [session] }
  }
  const issue = await reads.issue(asIssueId(id))
  if (!issue) return undefined
  // A task's monitor is its assignee's (POD-6288), so it reaches only that person's sessions on it
  // (POD-6368). Another member's session there has its own monitor if it wants one.
  const owner = issue.ownerUserId
  const members = await reads.sessionsOnIssue(issue.worktreePath, issue.id)
  return {
    userId: owner,
    places,
    sessions: members.filter((s) => !owner || s.ownerUserId === owner),
    coordinatorSessionId: issue.coordinatorSessionId ?? undefined,
  }
}

/**
 * The sessions one notice goes to: never the one that caused it or that it is about. On a task that
 * is the coordinator, or every running session when it has none, or the last active one when all sleep.
 */
export function targetsOf(
  subscriber: ResolvedSubscriber,
  notice: { readonly sessionId: SessionId | null; readonly causedBySessionId: SessionId | null },
): readonly SessionFacts[] {
  const able = subscriber.sessions.filter(
    (s) =>
      canBeTold(s) && s.sessionId !== notice.causedBySessionId && s.sessionId !== notice.sessionId,
  )
  const coordinator = able.find((s) => s.sessionId === subscriber.coordinatorSessionId)
  if (coordinator) return [coordinator]
  const running = able.filter((s) => s.status !== 'hibernated')
  if (running.length > 0) return running
  const [latest] = [...able].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
  return latest ? [latest] : []
}
