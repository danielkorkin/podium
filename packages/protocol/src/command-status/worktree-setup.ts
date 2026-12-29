/**
 * `worktree.setup` AS A PERSON SEES IT (POD-18): the project's files copied into a new worktree
 * and its setup commands run. Waiting for approval, a failure and a cancel all leave the task as
 * it is; the task's page offers Review or Retry beside this record.
 */

import type { WorktreeSetupCommandResult, WorktreeSetupFailure } from '../messages/machine-commands'
import { defineCommandStatus } from './define'

const PLANNED = 'eff_worktree-setup_'
const MADE = '_made'
/** The record of the setup an issue's first run waits for. */
export const plannedSetupId = (runId: string): string => `${PLANNED}${runId}`
/** The record of the setup asked for by the end of the command that made the worktree. */
export const madeSetupId = (madeBy: string): string => `${PLANNED}${madeBy}${MADE}`
/** Whether a starting session waits for the setup of this record. */
export const isPlannedSetup = (effectId: string): boolean =>
  effectId.startsWith(PLANNED) && !effectId.endsWith(MADE)

/** Said with a setup shown in a session, whose agent started without it. */
export const SETUP_NOT_WAITED_FOR = 'The agent is not waiting for it.'

type Result = Partial<WorktreeSetupCommandResult>

/** The most lines of output a person is shown here; the record keeps the last 16 KB. */
const OUTPUT_LINES_SHOWN = 12

/** What a person should know of the copied files: never their contents. */
function copyLines(result: Result): string[] {
  const paths = (state: string): string[] =>
    (result.copies ?? []).filter((copy) => copy.state === state).map((copy) => copy.path)
  const open = (result.copies ?? []).filter((copy) => copy.notIgnored).map((copy) => copy.path)
  const lines: string[] = []
  if (open.length > 0)
    lines.push(`Copied but not ignored by git, so it could be committed: ${open.join(', ')}`)
  const missing = paths('missing')
  if (missing.length > 0) lines.push(`Not in the main checkout: ${missing.join(', ')}`)
  const refused = paths('refused')
  if (refused.length > 0)
    lines.push(`Not copied, not a plain file inside the checkout: ${refused.join(', ')}`)
  return lines
}

export const worktreeSetupStatus = defineCommandStatus<Result, WorktreeSetupFailure>({
  kind: 'worktree.setup',
  title: 'Project setup',
  running: 'Setting up the worktree',
  stages: {
    copying: 'Copying files from the main checkout',
    running: 'Running the setup commands',
  },
  done: (result) => {
    if (result.outcome === 'nothing') return 'This project has no setup to run'
    if (result.outcome === 'adopted') return 'The worktree was there already; setup was not run'
    const copied = (result.copies ?? []).filter((copy) => copy.state === 'copied').length
    return copied > 0
      ? `Setup finished; ${copied} ${copied === 1 ? 'file' : 'files'} copied`
      : 'Setup finished'
  },
  cancel: 'any-time',
  keep: (result) => copyLines(result).length > 0,
  detail: (result) => {
    const lines = copyLines(result)
    if (result.error) lines.push(result.error)
    if (result.command) {
      lines.push(
        result.exitCode === undefined
          ? `Stopped at: ${result.command}`
          : `Stopped at: ${result.command} (exit code ${result.exitCode})`,
      )
    }
    if (result.output) {
      lines.push(
        ...result.output
          .split('\n')
          .filter((line) => line.trim() !== '')
          .slice(-OUTPUT_LINES_SHOWN),
      )
    }
    return lines.length > 0 ? lines : undefined
  },
  waitsOn: ['needs-approval'],
  reasons: {
    'needs-approval':
      'Waiting for your approval. Nothing was copied or run. Review the commands to allow them.',
    'invalid-file':
      'The project’s command file does not read, so nothing was run. Correct it, then retry.',
    'no-worktree': 'There is no worktree on {machine} to set up, so nothing was run.',
    'command-failed': 'A setup command failed on {machine}. See the output, then retry.',
    'timed-out': 'Setup took longer than its time limit, so {machine} stopped it. Retry it.',
    interrupted: '{machine} restarted during setup, so it did not finish. Retry it.',
  },
})
