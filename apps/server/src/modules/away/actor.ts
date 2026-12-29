import { AWAY_SENDER } from '@podium/commands'

/** Who an answer's record names as its actor in away mode: never the person, and not an agent. */
export const AWAY_ACTOR = `system:${AWAY_SENDER}`

/** The person's one switch. Its overseer has rights only while it is on (`capabilityForSession`). */
export const AWAY_PREFERENCE = 'away.enabled'
