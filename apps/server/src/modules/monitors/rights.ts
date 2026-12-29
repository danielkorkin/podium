/** WHO MAY WATCH WHAT (POD-155): asked when a monitor is added and again before every notice. */
import type { SessionId, UserId } from '@podium/model'
import type { SessionStore, Subscription } from '../../store'
import { machineOfLoginRef } from './login-ref'

/**
 * THE ONE CHECK FOR THE OVERSEER. An agent may watch `mine`, all of a person's work, only while it
 * is that person's away-mode overseer. Nothing says so yet: POD-154 adds the oversight scope and
 * answers here. Until then no agent may, and a person still can.
 */
export async function overseerMayWatchAll(
  _store: SessionStore,
  _agent: { readonly sessionId: SessionId; readonly userId: UserId },
): Promise<boolean> {
  return false
}

/** Who a monitor tells, as the rights need it. */
export interface MonitorSubscriber {
  /** The session's owner or the task's assignee. */
  readonly userId: UserId | undefined
  /** The repo, machine and plan the subscriber itself uses. */
  readonly places: () => Promise<readonly string[]>
}

export type WatchedSource = Pick<Subscription, 'sourceKind' | 'sourceRef' | 'createdBySessionId'>

/**
 * Why this subscriber may not watch this source; `undefined` when it may. A task may be watched by
 * every member, and an agent's own subtree limit is checked where it adds the monitor
 * (`assertSourceInSubtree`). Session events are private to the session's owner: that is checked per
 * notice, since any source can lead to a session.
 */
export async function watchRefusal(
  store: SessionStore,
  source: WatchedSource,
  subscriber: MonitorSubscriber,
): Promise<string | undefined> {
  if (source.sourceKind === 'mine') {
    const userId = subscriber.userId
    if (userId === undefined || source.sourceRef !== userId)
      return "you may watch only your own person's work"
    const agent = source.createdBySessionId as SessionId | undefined
    if (agent && !(await overseerMayWatchAll(store, { sessionId: agent, userId })))
      return 'only a person or the away-mode overseer may watch all of a person’s work'
    return undefined
  }
  if (['repo', 'machine', 'plan'].includes(source.sourceKind)) {
    if (!(await subscriber.places()).includes(source.sourceRef))
      return `you may watch only the ${source.sourceKind} your own session uses`
    const machineId = source.sourceKind === 'plan' ? machineOfLoginRef(source.sourceRef) : undefined
    if (machineId && (await store.machines.custodian(machineId)) !== subscriber.userId)
      return "this session runs on the machine's own sign-in, and only the machine's owner may watch that plan"
    return undefined
  }
  return undefined
}
