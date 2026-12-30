/**
 * WHY SOMETHING NEEDS YOU — the one vocabulary for "a person has to act", and
 * the one place an agent's ask becomes a reason.
 *
 * WHETHER an agent asks is not decided here: `coordinatedSeat`
 * (`seat-attention.ts`) is the verdict, with its role and its task's lifecycle.
 * This file only names what kind of act would answer it.
 */

import type { CoordinatedSeat, SeatInteractions, SeatSessionFacts } from './seat-attention'

/**
 *  - `answer`: a question to reply to.
 *  - `approve`: a permission, a plan or a merge to allow.
 *  - `decide`: a choice: an open offer, a decision task, a task marked as needing a person.
 *  - `review`: finished work to look at.
 *  - `failed`: the agent stopped on an error.
 */
export const NEEDS_YOU_REASONS = ['answer', 'approve', 'decide', 'review', 'failed'] as const
export type NeedsYouReason = (typeof NEEDS_YOU_REASONS)[number]

/** The words every screen uses: "Needs you · review". */
export const NEEDS_YOU_LABEL = 'Needs you'
export function needsYouLabel(reason?: NeedsYouReason | null): string {
  return reason ? `${NEEDS_YOU_LABEL} · ${reason}` : NEEDS_YOU_LABEL
}

/** "1 needs you", "3 need you". */
export function needsYouCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'needs' : 'need'} you`
}

/** What a turn the person interrupted says: it stopped, it did not finish, and it asks nothing. */
export const STOPPED_BY_YOU_LABEL = 'Stopped by you'

/** An open offer that a live coordinator above the agent answers: pending, but not on you. */
export const WITH_COORDINATOR_LABEL = 'With coordinator'

interface AgentNeedFacts {
  readonly kind?: string | null
  readonly plan?: boolean | null
}

/** What answers an agent that stopped for a person: a plan is approved, any other question answered. */
export function needReason(need: AgentNeedFacts | null | undefined): 'answer' | 'approve' {
  return need?.kind === 'question' && need.plan !== true ? 'answer' : 'approve'
}

export interface NeedsYouSessionFacts extends SeatSessionFacts {
  readonly agentState?:
    | (NonNullable<SeatSessionFacts['agentState']> & {
        readonly need?: AgentNeedFacts | null
      })
    | null
}

/**
 * The reason of a seat that asks, or null when it does not. An agent's own
 * state outranks its offer: a failed agent with an old offer has failed.
 * `offerReason` is what the offer is for, which only its task can say.
 */
export function seatNeedsYouReason(
  session: NeedsYouSessionFacts,
  seat: Pick<CoordinatedSeat, 'asks' | 'error'>,
  interactions: SeatInteractions,
  offerReason: NeedsYouReason = 'decide',
): NeedsYouReason | null {
  if (!seat.asks) return null
  if (seat.error) return 'failed'
  const state = session.agentState
  if (session.status !== 'exited') {
    if (state?.phase === 'needs_user') return needReason(state.need)
    if (state?.phase === 'idle' && state.idle?.kind === 'question') return 'answer'
    if (state?.phase === 'idle' && state.idle?.kind === 'approval') return 'approve'
  }
  if (session.concertmasterAskedAt || interactions.count > 0) return 'answer'
  return offerReason
}

/** Whether the person interrupted this agent and nothing has run since. */
export function sessionStoppedByYou(session: SeatSessionFacts): boolean {
  return (
    session.status !== 'exited' &&
    session.archived !== true &&
    session.agentState?.phase === 'idle' &&
    session.agentState.idle?.kind === 'interrupted'
  )
}
