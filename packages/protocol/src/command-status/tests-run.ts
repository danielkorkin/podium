/**
 * `tests.run` AS A PERSON SEES IT (POD-13): the project's tests in a task's worktree. The record
 * tells how the last request went; the result itself stays on the task (`issueTestState`), where
 * it outlives this record.
 */
import type { IssueTestIncompleteReason, IssueTestRun } from '@podium/model'
import type { TestsRunCommandResult, TestsRunFailure } from '../messages/machine-commands'
import { defineCommandStatus } from './define'

type Result = Partial<TestsRunCommandResult>

const FAILURES_SHOWN = 10
const OUTPUT_LINES_SHOWN = 12

/** "12 passed, 1 failed, 2 skipped", or `undefined` without counts. */
export function testCountsText(run: Pick<IssueTestRun, 'counts'>): string | undefined {
  const { counts } = run
  if (!counts) return undefined
  return [
    `${counts.passed} passed`,
    ...(counts.failed > 0 ? [`${counts.failed} failed`] : []),
    ...(counts.skipped > 0 ? [`${counts.skipped} skipped`] : []),
  ].join(', ')
}

/** Why a run did not cover all of the tests, for a person. */
export const TEST_INCOMPLETE_TEXT: Readonly<Record<IssueTestIncompleteReason, string>> = {
  stopped: 'Stopped before the tests finished.',
  'timed-out': 'Stopped after 60 minutes, before the tests finished.',
  interrupted: 'Podium restarted on the machine before the tests finished.',
  'results-missing': 'The run did not write every result file the project names.',
  'none-ran': 'The result files name no test that ran.',
}

export const testsRunStatus = defineCommandStatus<
  Result,
  TestsRunFailure | IssueTestIncompleteReason | 'tests-failed'
>({
  kind: 'tests.run',
  title: 'Tests',
  running: 'Running the tests',
  stages: { reading: 'Reading the files to test', running: 'Running the test command' },
  done: ({ run }) => {
    const counts = run && testCountsText(run)
    return counts ?? 'The test command passed; it reported no counts'
  },
  cancel: 'any-time',
  shortfall: ({ run }) =>
    run?.outcome === 'failed'
      ? 'tests-failed'
      : run?.outcome === 'incomplete'
        ? (run.incomplete ?? 'results-missing')
        : undefined,
  detail: (result) => {
    const { run } = result
    const lines: string[] = []
    if (result.error) lines.push(result.error)
    const counts = run && testCountsText(run)
    if (counts) lines.push(counts)
    for (const failure of run?.failures.slice(0, FAILURES_SHOWN) ?? [])
      lines.push(`Failed: ${failure.suite ? `${failure.suite} › ` : ''}${failure.name}`)
    const more = (run?.counts?.failed ?? 0) - Math.min(run?.failures.length ?? 0, FAILURES_SHOWN)
    if (more > 0) lines.push(`and ${more} more failed`)
    if (run?.outcome === 'failed' && run.incomplete)
      lines.push(TEST_INCOMPLETE_TEXT[run.incomplete])
    if (run?.missing?.length) lines.push(`Result files not written: ${run.missing.join(', ')}`)
    if (result.command)
      lines.push(
        run?.exitCode === undefined
          ? `Stopped at: ${result.command}`
          : `Stopped at: ${result.command} (exit code ${run.exitCode})`,
      )
    if (run && run.outcome !== 'passed' && result.output)
      lines.push(
        ...result.output
          .split('\n')
          .filter((line) => line.trim() !== '')
          .slice(-OUTPUT_LINES_SHOWN),
      )
    return lines.length > 0 ? lines : undefined
  },
  waitsOn: ['needs-approval'],
  reasons: {
    'needs-approval':
      'Waiting for your approval. No tests were run. Review the project’s commands to allow them.',
    'invalid-file':
      'The project’s command file does not read, so no tests were run. Correct it, then run them again.',
    'no-tests': 'The project names no test command for {machine}, so no tests were run.',
    'no-worktree': 'There is no worktree on {machine} to test, so no tests were run.',
    'not-run': '{machine} could not run the tests. See the detail, then run them again.',
    'tests-failed': 'The tests did not pass on {machine}. See what failed.',
    ...TEST_INCOMPLETE_TEXT,
  },
})
