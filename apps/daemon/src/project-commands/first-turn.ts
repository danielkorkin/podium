/**
 * THE FIRST TURN IN A NEW WORKTREE WAITS FOR ITS SETUP (POD-18), so an agent does not start work
 * before the dependencies are there. Only a `worktree.setup` WITH A PLAN is waited for: the server
 * makes one just before an issue's first `session.run`, and only for a person who approved this
 * project's commands before. The wait is bounded by the setup's own time limit, and cancelling the
 * setup ends it at once.
 *
 * It never fails a start. When the setup did not complete the agent starts, and one sentence in
 * its instructions says so. How a setup ended is kept in memory only until that start reads it.
 */
import type { MachineCommandRunner } from '../machine-commands'

export const SETUP_NOT_COMPLETE_INSTRUCTION =
  "This project's setup commands did not complete in this worktree, so dependencies or local " +
  'files such as .env may be missing. The person can see the setup and retry it on the task.'

/** How a planned setup ended; `incomplete` for any end but a completed or an unneeded setup. */
export type PlannedSetupEnd = 'complete' | 'incomplete'

export interface PlannedSetups {
  /** A planned setup of the worktree ended. */
  ended(worktreePath: string, end: PlannedSetupEnd): void
  /** A setup asked for again completed: an earlier end no longer says how the worktree is. */
  repaired(worktreePath: string): void
  /** Wait for the worktree's open planned setup; how the last one ended, read once. */
  settle(worktreePath: string, signal: AbortSignal): Promise<PlannedSetupEnd | undefined>
}

export function plannedSetups(runner: Pick<MachineCommandRunner, 'whenEnded'>): PlannedSetups {
  const ends = new Map<string, PlannedSetupEnd>()
  return {
    ended: (worktreePath, end) => void ends.set(worktreePath, end),
    repaired: (worktreePath) => void ends.delete(worktreePath),
    async settle(worktreePath, signal) {
      const waited = await runner.whenEnded(
        (command) =>
          command.kind === 'worktree.setup' &&
          command.partition === `worktree:${worktreePath}` &&
          (command.body as { plan?: unknown } | null)?.plan !== undefined,
        signal,
      )
      const end = ends.get(worktreePath)
      ends.delete(worktreePath)
      // One cancelled before it began notes nothing.
      return end ?? (waited ? 'incomplete' : undefined)
    },
  }
}
