/**
 * CHOOSING AN AGENT, AS A START'S RECORD SHOWS IT (POD-12). While the model reads the person's
 * written rules the record's stage says so on every device, and a cancel ends the start with
 * nothing started. After that a start runs to its end, as it always did.
 */
import { CHOOSING_AGENT_STAGE } from '@podium/model'
import { type RouteAsk, StartCancelled } from '../agent-profiles/routing'
import type { EffectOutcome, EffectRunContext } from './registry'

export type StartWatch = Required<Pick<RouteAsk, 'choosing' | 'signal'>> & {
  readonly stopped: AbortSignal
}

export const startWatchOf = (ctx: EffectRunContext<unknown>): StartWatch => ({
  signal: ctx.signal,
  stopped: ctx.stopped,
  choosing: async (on) => await ctx.stage(on ? CHOOSING_AGENT_STAGE : 'starting'),
})

/** The end of a start that was cancelled while its agent was chosen; undefined for any other
 *  fault. A process that is going away leaves the record to its recovery. */
export const startCancelled = (error: unknown, watch?: StartWatch): EffectOutcome | undefined =>
  error instanceof StartCancelled
    ? { status: watch?.stopped.aborted ? 'running' : 'cancelled' }
    : undefined
