/**
 * WHAT EVERY OVERSEER WATCHES FROM ITS START (POD-163; docs/design/POD-149-overseer.md §3), on all
 * of its person's work. Added when its session's row is there, so a replacement has them too. It may
 * remove them and add others. The look's own check for idle agents stays as the backstop.
 */
import { OVERSEER_ROLE, type SessionId } from '@podium/model'
import type { ApiServices } from '../../api-services'
import type { SessionStore } from '../../store'

export const STARTING_MONITORS: readonly {
  readonly event: string
  readonly filter?: Readonly<Record<string, string>>
  readonly note?: string
}[] = [
  { event: 'session.finished' },
  { event: 'session.errored' },
  { event: 'session.exited' },
  { event: 'session.waiting' },
  { event: 'session.quiet', filter: { for: '20m' }, note: 'It may hang. Read it before you act.' },
  { event: 'work.idle', note: 'Nobody works. Look for ready work.' },
  { event: 'issue.stage_changed:review', note: 'Finished work: is something ready after it?' },
  { event: 'plan.reached', note: 'Agents on this plan stand still until it resets.' },
  { event: 'plan.reset' },
  { event: 'machine.offline', note: 'Agents there cannot be reached.' },
]

/** In the caller's transaction. Nothing once the session is not its person's overseer any more. */
export async function addStartingMonitors(
  store: SessionStore,
  services: Pick<ApiServices, 'issues' | 'monitors'>,
  sessionId: SessionId,
): Promise<void> {
  const session = await store.sessions.getSession(sessionId)
  const person = session?.ownerUserId
  if (session?.role !== OVERSEER_ROLE || !person) return
  const run = await store.overseer.openRun(person)
  if (run?.sessionId !== sessionId || run.handoverAskedAt !== null) return
  for (const monitor of STARTING_MONITORS)
    await services.issues.attention.subscriptionAdd(services.monitors.delivery.writer, {
      ...monitor,
      subscriberKind: 'session',
      subscriberId: sessionId,
      sourceKind: 'mine',
      sourceRef: person,
      wake: true,
      createdBySessionId: sessionId,
    })
}
