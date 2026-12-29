import { AWAY_SENDER } from '@podium/commands'
import type { UserId } from '@podium/model'
import type { SessionStore } from '../../store'

/** Who an answer's record names as its actor in away mode: never the person, and not an agent. */
export const AWAY_ACTOR = `system:${AWAY_SENDER}`

/** The person's one switch. Its overseer has rights only while they are away ({@link isAwayNow}). */
export const AWAY_PREFERENCE = 'away.enabled'

/** When this time away ends by itself: an ISO time, or empty or absent for no end. */
export const AWAY_UNTIL_PREFERENCE = 'away.thisTime.until'

/** Whether a stored end has passed. A value that is no time never does. */
export const awayTimeIsUp = (until: unknown, now: number): boolean =>
  typeof until === 'string' && Date.parse(until) <= now

/** Whether this person is away NOW: the switch is on and its end, if it has one, is still to come.
 *  From that moment nothing counts them as away, though the watch turns the switch off a little
 *  later. */
export async function isAwayNow(
  store: { readonly settings: Pick<SessionStore['settings'], 'preferenceFor'> },
  userId: UserId,
  now = Date.now(),
): Promise<boolean> {
  return (
    (await store.settings.preferenceFor(userId, AWAY_PREFERENCE)) === true &&
    !awayTimeIsUp(await store.settings.preferenceFor(userId, AWAY_UNTIL_PREFERENCE), now)
  )
}
