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
  'results-missing': 'Not every result file of this run could be read.',
  'none-ran': 'No tests ran: the result files name none, or only skipped ones.',
}

/** What limits or explains a run's result, for a person; the same on every client. */
export function testRunNotes(run: IssueTestRun): string[] {
  const { failedBy = [], counts } = run
  const exit =
    run.exitCode === undefined ? 'was ended by a signal' : `ended with exit code ${run.exitCode}`
  const ran = counts ? counts.passed + counts.failed : undefined
  return [
    ...(failedBy.includes('totals')
      ? ['A result file states failures that it does not name.']
      : []),
    ...(failedBy.includes('command')
      ? failedBy.length > 1
        ? []
        : [
            ran === undefined
              ? `The command ${exit}.`
              : `${ran === 0 ? 'No tests ran' : 'No test is reported as failed'}, but the command ${exit}.`,
          ]
      : failedBy.length > 0 && !run.incomplete
        ? ['The command ended with exit code 0, but its result files report failures.']
        : []),
    ...(run.incomplete ? [TEST_INCOMPLETE_TEXT[run.incomplete]] : []),
    ...(run.missing?.length
      ? [`Not written by this run, or not readable: ${run.missing.join(', ')}`]
      : []),
    ...(run.wrote?.length
      ? [
          `New files, taken as output of the tests: ${run.wrote.join(', ')}. Let git ignore them if they are.`,
        ]
      : []),
    ...(run.byAgent ? ['Started by an agent.'] : []),
  ]
}

/** Why the result may not hold for the code as it is; `undefined` when it held at `comparedAt`. */
export function testStaleText(run: IssueTestRun, stale: boolean): string | undefined {
  if (run.changed?.length) {
    const more = (run.changedCount ?? 0) - run.changed.length
    return `The code changed while the tests ran: ${run.changed.join(', ')}${more > 0 ? ` and ${more} more` : ''}. If the tests write such a file, let git ignore it, or name it under “results” if it is a JUnit report.`
  }
  if (run.startedAt && !run.tree) return 'Podium could not check whether the code changed since.'
  return stale ? 'The code has changed since this run.' : undefined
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
    if (run) {
      lines.push(...testRunNotes(run))
      const changed = testStaleText(run, false)
      if (changed) lines.push(changed)
    }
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
