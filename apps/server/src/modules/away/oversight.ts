/**
 * IS THIS SESSION ITS PERSON'S OVERSEER NOW (POD-154)? The one rule for when an overseer's rights
 * begin and end, read from the rows at every question: `capabilityForSession` mints the scope from
 * it, and a monitor of all of a person's work (`modules/monitors/rights.ts`) is told by it.
 *
 * True while the session has the role, its person's open run names it, no handover was asked and
 * away mode is on. Turned off, the run ends at the watch's next look; the rights end now.
 */
import { OVERSEER_ROLE, type SessionId, type UserId } from '@podium/model'
import { AWAY_PREFERENCE } from './actor'

interface OversightReads {
  readonly users: { get(id: UserId): Promise<unknown> }
  readonly overseer: {
    openRun(
      owner: UserId,
    ): Promise<{ sessionId: string | null; handoverAskedAt: string | null } | undefined>
  }
  readonly settings: { preferenceFor(userId: UserId, key: string): Promise<unknown> }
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
  return (await store.settings.preferenceFor(owner, AWAY_PREFERENCE)) === true
}
