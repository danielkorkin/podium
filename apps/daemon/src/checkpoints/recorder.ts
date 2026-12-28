/**
 * A CHECKPOINT AT EVERY TURN'S START AND END, FOR EVERY AGENT (POD-17).
 *
 * The daemon owns one state per session, whatever its harness and driver (`../agent-state`). A
 * turn starts when that state enters a turn and ends when it leaves one, so nothing here knows a
 * harness. A state folded again from history (`replayed`) takes no checkpoint: its moment is past.
 *
 * NOTHING WAITS FOR IT. A checkpoint is taken beside the agent, never before its turn is allowed to
 * begin; one that fails is logged. When nothing changed since the turn before ended, that turn's
 * checkpoint is this one's start and none is made. When a file changed after the turn began, the
 * agent was already editing, and the checkpoint is marked `approximate`.
 *
 * ONE AT A TIME PER CHECKOUT, and at most one more waiting: many agents share a main checkout, and
 * a checkpoint that has not started yet will read the files of every turn that ended before it.
 */
import type { ObservedAgentState } from '@podium/harness'
import { createLogger } from '@podium/logger'
import { isTurnOpen, type SessionId } from '@podium/model'
import type { CheckpointReason } from '@podium/protocol'
import { withWorktreePathLock } from '../git/repo-lock'
import type { Checkout } from './store'
import { checkoutOf, takeCheckpoint } from './store'

const log = createLogger('daemon:checkpoints')

/**
 * Whether the agent is in a turn. A question it waits on is inside the turn. An agent whose state
 * was never reported (`unknown`) is not: one just started, or one that never reports, would
 * otherwise block every restore.
 */
export const inTurn = (state: ObservedAgentState | undefined): boolean =>
  state !== undefined && state.phase !== 'unknown' && isTurnOpen(state)

/** When the turn began: the harness's own time when it is earlier than the news of it. */
const beganAt = (state: ObservedAgentState): number => {
  const since = Date.parse(state.since)
  return Number.isNaN(since) ? Date.now() : Math.min(since, Date.now())
}

/** One end of a turn. `turnBegan` (ms) only at its start. */
export interface Boundary {
  readonly reason: CheckpointReason
  readonly sessionId: SessionId
  readonly turnBegan?: number
}

export interface CheckpointRecorderDeps {
  /** The folder a session works in now; undefined for one this daemon does not hold. */
  cwdOf(sessionId: SessionId): string | undefined
  readonly take?: (checkout: Checkout, input: Boundary) => Promise<unknown>
}

export interface CheckpointRecorder {
  observed(sessionId: SessionId, state: ObservedAgentState, replayed: boolean): void
  /** Every checkpoint asked for so far is taken. For tests and a clean stop. */
  settled(): Promise<void>
  close(): void
}

interface Line {
  running: Promise<void>
  next?: Boundary
}

export function createCheckpointRecorder(deps: CheckpointRecorderDeps): CheckpointRecorder {
  const take =
    deps.take ??
    (async (checkout, input) =>
      await withWorktreePathLock(checkout.root, () => takeCheckpoint(checkout, input)))
  const turns = new Map<SessionId, boolean>()
  const lines = new Map<string, Line>()
  const asked = new Set<Promise<void>>()
  let closed = false

  const run = async (checkout: Checkout, input: Boundary): Promise<void> => {
    try {
      await take(checkout, input)
    } catch (err) {
      log.warn('could not take a checkpoint', { root: checkout.root, reason: input.reason, err })
    }
  }

  const start = (checkout: Checkout, input: NonNullable<Line['next']>): Promise<void> => {
    const line = lines.get(checkout.root)
    if (line) {
      line.next = input
      return line.running
    }
    const made: Line = { running: Promise.resolve() }
    lines.set(checkout.root, made)
    made.running = (async () => {
      let now: Line['next'] = input
      while (now && !closed) {
        made.next = undefined
        await run(checkout, now)
        now = made.next
      }
      lines.delete(checkout.root)
    })()
    return made.running
  }

  const boundary = async (input: Boundary): Promise<void> => {
    const cwd = deps.cwdOf(input.sessionId)
    const checkout = cwd ? await checkoutOf(cwd) : undefined
    if (!checkout || closed) return
    await start(checkout, input)
  }

  return {
    observed(sessionId, state, replayed) {
      if (closed) return
      const now = inTurn(state)
      const before = turns.get(sessionId)
      if (state.phase === 'ended') turns.delete(sessionId)
      else turns.set(sessionId, now)
      // The first state after a daemon start may be the end of a turn that ran meanwhile; when it
      // is not, the files are those of the newest checkpoint and none is made.
      if (replayed || before === now || (before === undefined && state.phase === 'unknown')) return
      const work = boundary(
        now
          ? { reason: 'turn-start', sessionId, turnBegan: beganAt(state) }
          : { reason: 'turn-end', sessionId },
      ).catch((err) => log.warn('could not take a checkpoint', { sessionId, err }))
      asked.add(work)
      void work.finally(() => asked.delete(work))
    },
    async settled() {
      while (asked.size > 0) await Promise.all(asked)
    },
    close() {
      closed = true
    },
  }
}
