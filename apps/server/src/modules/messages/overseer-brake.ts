/** THE OVERSEER'S BRAKE (POD-163): what counts as a session doing something since a message. */
import type { AgentState } from '@podium/model'

/** This many messages without activity after them, and the next is refused. */
export const OVERSEER_UNANSWERED_MAX = 2
/** A turn that fails sooner than this did no work. */
const WORKED_MS = 60_000
/** How far before a turn that failed at once the messages that started it can be. */
const BEFORE_FAILED_TURN_MS = 60 * 60_000

/**
 * When the session last did something by itself: the start of the state it is in. A turn that failed
 * at once is no activity, or each message to an agent that cannot work would allow the next.
 */
export function lastActivityAt(session: {
  readonly createdAt: string
  readonly agentState?: AgentState | undefined
}): number {
  const state = session.agentState
  if (!state) return Date.parse(session.createdAt)
  const since = Date.parse(state.since)
  if (state.state !== 'error') return since
  const started = Date.parse(state.turnStartedAt ?? state.since)
  return since - started >= WORKED_MS ? since : started - BEFORE_FAILED_TURN_MS
}
