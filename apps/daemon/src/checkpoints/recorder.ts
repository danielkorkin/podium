/**
 * A CHECKPOINT AT EVERY TURN'S START AND END, FOR EVERY AGENT (POD-17).
 *
 * The daemon owns one state per session, whatever its harness and driver (`../agent-state`). A
 * turn starts when that state enters a turn and ends when it leaves one, so nothing here knows a
 * harness. A state folded again from history (`replayed`) takes no checkpoint: its moment is past.
 *
 * NOTHING WAITS FOR IT. A checkpoint is taken beside the agent, never before its turn is allowed to
 * begin; one that fails is logged. The end of the turn before has the files as they were.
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
import { checkoutOf, sweepCheckpoints, takeCheckpoint } from './store'

const log = createLogger('daemon:checkpoints')

/** The most repositories remembered for a clean-up after a worktree's removal. */
const REPOS_REMEMBERED = 200

/**
 * Whether the agent is in a turn. A question it waits on is inside the turn. An agent whose state
 * was never reported (`unknown`) is not: one just started, or one that never reports, would
 * otherwise block every restore.
 */
export const inTurn = (state: ObservedAgentState | undefined): boolean =>
  state !== undefined && state.phase !== 'unknown' && isTurnOpen(state)

export interface CheckpointRecorderDeps {
  /** The folder a session works in now; undefined for one this daemon does not hold. */
  cwdOf(sessionId: SessionId): string | undefined
  readonly take?: (
    checkout: Checkout,
    input: { reason: CheckpointReason; sessionId: SessionId },
  ) => Promise<unknown>
}

export interface CheckpointRecorder {
  observed(sessionId: SessionId, state: ObservedAgentState, replayed: boolean): void
  /** A worktree may be gone: drop the checkpoints of those that are. */
  worktreesChanged(): Promise<void>
  /** Every checkpoint asked for so far is taken. For tests and a clean stop. */
  settled(): Promise<void>
  close(): void
}

interface Line {
  running: Promise<void>
  next?: { reason: CheckpointReason; sessionId: SessionId }
}

export function createCheckpointRecorder(deps: CheckpointRecorderDeps): CheckpointRecorder {
  const take =
    deps.take ??
    (async (checkout, input) =>
      await withWorktreePathLock(checkout.root, () => takeCheckpoint(checkout, input)))
  const turns = new Map<SessionId, boolean>()
  const lines = new Map<string, Line>()
  /** The git folders of the repositories this daemon took a checkpoint in, the latest last. */
  const repos = new Set<string>()
  const asked = new Set<Promise<void>>()
  let closed = false

  const run = async (
    checkout: Checkout,
    input: { reason: CheckpointReason; sessionId: SessionId },
  ): Promise<void> => {
    try {
      await take(checkout, input)
      await sweepCheckpoints(checkout.commonDir)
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

  const boundary = async (reason: CheckpointReason, sessionId: SessionId): Promise<void> => {
    const cwd = deps.cwdOf(sessionId)
    const checkout = cwd ? await checkoutOf(cwd) : undefined
    if (!checkout || closed) return
    repos.delete(checkout.commonDir)
    repos.add(checkout.commonDir)
    if (repos.size > REPOS_REMEMBERED) repos.delete(repos.values().next().value as string)
    await start(checkout, { reason, sessionId })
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
      const work = boundary(now ? 'turn-start' : 'turn-end', sessionId).catch((err) =>
        log.warn('could not take a checkpoint', { sessionId, err }),
      )
      asked.add(work)
      void work.finally(() => asked.delete(work))
    },
    async worktreesChanged() {
      for (const commonDir of repos) {
        try {
          await sweepCheckpoints(commonDir)
        } catch (err) {
          log.warn('could not drop the checkpoints of a removed worktree', { commonDir, err })
        }
      }
    },
    async settled() {
      while (asked.size > 0) await Promise.all(asked)
    },
    close() {
      closed = true
    },
  }
}
