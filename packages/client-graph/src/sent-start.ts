/**
 * HOW A START THIS DEVICE SENT ENDED, for the text it carried (POD-68).
 *
 * The server writes a session's row, its first prompt and its run in one commit.
 * So a start that ended without a row lost its prompt, and only the sender's
 * device still has it; one whose row exists holds the prompt itself, even when
 * its agent then failed to start.
 */
import type { SessionId } from '@podium/model'
import type { MobxPool } from './pool'

export type SentStart = 'under-way' | 'started' | 'cancelled' | 'failed'

/** TRACKED. */
export function sentStart(pool: MobxPool, sessionId: SessionId): SentStart {
  const session = pool.sessionObject(sessionId)
  const status = session.launch?.status
  if (status === 'cancelled' || status === 'succeeded')
    return status === 'cancelled' ? 'cancelled' : 'started'
  // Painted: no row exists. A refused create ends this way with no record at all.
  if (pool.spawnPlaceholders()?.has(sessionId))
    return session.status === 'exited' ? 'failed' : 'under-way'
  // Ended and not painted: its row is here, or (just after a reload) the paint is not yet.
  if (status !== undefined && !session.launch?.inFlight)
    return pool.resident('session', sessionId) === 'resident' ? 'started' : 'under-way'
  return 'under-way'
}

/** The failed start's reason, as the box says it. */
export function sentStartError(pool: MobxPool, sessionId: SessionId): string {
  const session = pool.sessionObject(sessionId)
  const why = session.launch?.error?.message ?? session.spawnFailure ?? 'it did not run'
  return `Couldn't start the agent — ${/[.!?]$/.test(why) ? why : `${why}.`}`
}
