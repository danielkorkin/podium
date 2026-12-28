/**
 * A NEW WORKTREE IS SET UP BY ONE MACHINE COMMAND (POD-18): the project's listed files are copied
 * from the main checkout and its setup lines run, once the person approved exactly them
 * (`../project-commands/definition.ts`).
 *
 * - WITH A PLAN (an issue's first start on a project this person has approved before) it makes the
 *   worktree itself, by the one work-folder function, and the start's `session.run` waits for this
 *   command's end before its own first step (`../project-commands/first-turn.ts`). That run
 *   then adopts the folder. A worktree that was there already is `adopted` and runs nothing.
 * - WITHOUT ONE it sets up the worktree that is there: a person's approval or retry, or the server
 *   asking after a start made a worktree of a project not approved yet. No agent waits for it.
 *
 * The work-folder function takes and releases the repository's and the path's locks; nothing here
 * holds a lock while files are copied or a command runs. Commands of one worktree run one at a
 * time (the partition), so a removal never overlaps a setup.
 *
 * Every end is a result: a failure keeps the worktree and the task as they are, and can be asked
 * for again. AFTER A DAEMON RESTART it ends `interrupted` and is not run again by itself: half an
 * install may still be running.
 */
import { stat } from 'node:fs/promises'
import {
  WorktreeSetupCommandBody,
  type WorktreeSetupCommandResult,
  type WorktreeSetupCopy,
  type WorktreeSetupFailure,
} from '@podium/protocol/daemon'
import { cutGitOutput } from '../git/output'
import type {
  CommandKindDefinition,
  CommandRunContext,
  CommandRunOutcome,
} from '../machine-commands/kinds'
import { copiedSecrets, copyListedFiles, withoutSecrets } from '../project-commands/copy'
import {
  linesHere,
  type ResolvedProjectCommands,
  resolveProjectCommands,
} from '../project-commands/definition'
import type { PlannedSetups } from '../project-commands/first-turn'
import { runLines } from '../project-commands/run-lines'
import { ensureWorkFolder, type WorkFolderDeps } from './work-folder'
import { workFolderPlanOf } from './worktree-ensure-command'

export interface WorktreeSetupCommandDeps {
  checkoutsChanged?: () => Promise<unknown>
  workFolder?: WorkFolderDeps
  /** Hears how a setup with a plan ended: the first start in the worktree reads it. */
  setups?: Pick<PlannedSetups, 'ended' | 'repaired'>
  /** The environment of the project's commands. */
  env(folders: { repoPath: string; worktreePath: string }): Promise<NodeJS.ProcessEnv>
}

const OUTPUT_KEEP_BYTES = 16 * 1024

const failed = (
  reason: WorktreeSetupFailure,
  result: WorktreeSetupCommandResult = {},
): CommandRunOutcome => ({ state: 'failed', reason, result })

/** The end of a definition that may not run, or `undefined` for one that may. */
function notRunnable(
  resolved: ResolvedProjectCommands,
  copies?: WorktreeSetupCopy[],
): CommandRunOutcome | undefined {
  const extra = copies?.length ? { copies } : {}
  switch (resolved.state) {
    case 'none':
      return { state: 'succeeded', result: { outcome: 'nothing', ...extra } }
    case 'invalid':
      return failed('invalid-file', { error: resolved.error.slice(0, 2000), ...extra })
    case 'needs-approval':
      return failed('needs-approval', { review: resolved.review, ...extra })
    case 'approved':
      return undefined
  }
}

export function worktreeSetupCommand(
  deps: WorktreeSetupCommandDeps,
): CommandKindDefinition<WorktreeSetupCommandBody> {
  const run = async (
    body: WorktreeSetupCommandBody,
    context: CommandRunContext,
  ): Promise<CommandRunOutcome> => {
    const { worktreePath, repoPath, grant } = body
    const { signal } = context
    if (signal.aborted) return { state: 'cancelled' }
    if (body.plan) {
      const made = await ensureWorkFolder(workFolderPlanOf(body.plan), deps.workFolder)
      if (!made.ok) return failed('no-worktree', { error: made.message.slice(0, 2000) })
      if (!made.created && !body.unfinished) {
        return { state: 'succeeded', result: { outcome: 'adopted' } }
      }
      await deps.checkoutsChanged?.()
    } else if (!(await stat(worktreePath).catch(() => undefined))?.isDirectory()) {
      return failed('no-worktree', { error: `${worktreePath} is not on this machine` })
    }
    const first = await resolveProjectCommands({ worktreePath, grant })
    const stopped = notRunnable(first)
    if (stopped || first.state !== 'approved') return stopped ?? failed('invalid-file')
    if (signal.aborted) return { state: 'cancelled' }

    let copies: WorktreeSetupCopy[] = []
    if (first.commands.copy.length > 0) {
      context.progress('copying')
      copies = await copyListedFiles({
        mainCheckout: repoPath,
        worktreePath,
        paths: first.commands.copy,
      })
    }
    if (signal.aborted) return { state: 'cancelled' }
    // READ AGAIN IMMEDIATELY BEFORE RUNNING: what runs is what was hashed a moment ago.
    const now = await resolveProjectCommands({ worktreePath, grant })
    const changed = notRunnable(now, copies)
    if (changed || now.state !== 'approved') return changed ?? failed('invalid-file')
    const about: WorktreeSetupCommandResult = {
      review: now.review,
      ...(copies.length ? { copies } : {}),
    }
    const lines = linesHere(now.commands.setup)
    if (lines.length === 0) {
      return {
        state: 'succeeded',
        result: { ...about, outcome: copies.length ? 'done' : 'nothing' },
      }
    }
    context.progress('running')
    const ran = await runLines({
      lines,
      cwd: worktreePath,
      env: await deps.env({ repoPath, worktreePath }),
      timeoutMs: now.commands.setupTimeoutSeconds * 1000,
      signal,
    })
    if (ran.state === 'cancelled') return { state: 'cancelled' }
    const secrets = await copiedSecrets(worktreePath, copies)
    const output = withoutSecrets(ran.output, secrets).trimEnd()
    const result: WorktreeSetupCommandResult = {
      ...about,
      ...(output ? cutGitOutput(output, OUTPUT_KEEP_BYTES) : {}),
    }
    switch (ran.state) {
      case 'done':
        return { state: 'succeeded', result: { ...result, outcome: 'done' } }
      case 'timed-out':
        return failed('timed-out', { ...result, command: ran.line })
      case 'failed':
        return failed('command-failed', {
          ...result,
          command: ran.line,
          ...(ran.exitCode !== undefined ? { exitCode: ran.exitCode } : {}),
        })
    }
  }
  const noted = (body: WorktreeSetupCommandBody, outcome: CommandRunOutcome): void => {
    if (body.plan) {
      deps.setups?.ended(
        body.worktreePath,
        outcome.state === 'succeeded' ? 'complete' : 'incomplete',
      )
    } else if (outcome.state === 'succeeded') deps.setups?.repaired(body.worktreePath)
  }
  return {
    schema: WorktreeSetupCommandBody,
    run: async (body, context) => {
      let outcome: CommandRunOutcome
      try {
        outcome = await run(body, context)
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        outcome = failed('command-failed', { error: text.slice(0, 2000) })
      }
      noted(body, outcome)
      return outcome
    },
    onRestart: {
      check: async (body) => {
        const outcome = failed('interrupted')
        noted(body, outcome)
        return outcome
      },
    },
  }
}
