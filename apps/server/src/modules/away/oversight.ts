/**
 * IS THIS SESSION ITS PERSON'S OVERSEER NOW (POD-154)? The one rule for when an overseer's rights
 * begin and end, read from the rows at every question: `capabilityForSession` mints the scope from
 * it, and a monitor of all of a person's work (`modules/monitors/rights.ts`) is told by it.
 *
 * True while the session has the role, its person's open run names it, no handover was asked and
 * away mode is on. Turned off, or past its own end, the run ends at the watch's next look; the
 * rights end now.
 */
import { OVERSEER_ROLE, type SessionId, type UserId, usageLimitStop } from '@podium/model'
import type { SessionStore } from '../../store'
import { presentRowOf } from '../live-readings/session-now'
import { isAwayNow } from './actor'
import { troubleOf } from './watch-state'

interface OversightReads {
  readonly users: Pick<SessionStore['users'], 'get'>
  readonly overseer: Pick<SessionStore['overseer'], 'openRun'>
  readonly settings: Pick<SessionStore['settings'], 'preferenceFor'>
}

export async function overseesNow(
  store: OversightReads,
  session: {
    readonly sessionId: SessionId
    readonly role?: string | null | undefined
    readonly ownerUserId?: UserId | null | undefined
  },
): Promise<boolean> {
  const owner = session.ownerUserId
  if (session.role !== OVERSEER_ROLE || !owner) return false
  const run = await store.overseer.openRun(owner)
  if (run?.sessionId !== session.sessionId || run.handoverAskedAt !== null) return false
  // A disabled or removed person's overseer has none.
  if (!(await store.users.get(owner))) return false
  return await isAwayNow(store, owner)
}

/**
 * DOES AN OVERSEER LOOK AFTER THIS PERSON'S AGENTS NOW (POD-163)? Then the pushes about an agent's
 * turn (it finished, it waits for you) are held: the overseer hears of it, and only what is blocked
 * on the person is pushed. False whenever nobody would hear of it: the overseer has not started, has
 * ended, was asked for its handover, or is not ABLE to work: it stands on an error or a used-up
 * plan, or the last look found it stuck or given up (`supervise.ts`, POD-247).
 */
export async function overseerHoldsPushes(store: SessionStore, person: UserId): Promise<boolean> {
  const run = await store.overseer.openRun(person)
  if (!run?.sessionId) return false
  const session = await presentRowOf(store, run.sessionId)
  return (
    session !== undefined &&
    session.status !== 'exited' &&
    !session.archived &&
    !session.deletedAt &&
    session.agentState?.state !== 'error' &&
    // A used-up plan can also stand as a menu, as a blocked agent.
    usageLimitStop(session.agentState) === undefined &&
    (await overseesNow(store, {
      sessionId: session.id,
      role: session.role,
      ownerUserId: session.ownerUserId,
    })) &&
    (await troubleOf(store, person, run.id)) === undefined
  )
}
