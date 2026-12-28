/**
 * A TASK'S TESTS, FOR ITS PAGE (POD-13): the last run and the command that is running them, in the
 * same words on every client app.
 *
 * Reading the state holds the task's `issueTestState.ofIssue` collection, so a device keeps it only
 * while the page is open.
 */
import type { IssueTestFailure } from '@podium/model/browser'
import {
  testCountsText,
  testRunNotes,
  testStaleText,
  testsRunStatus,
} from '@podium/protocol/command-status'
import { here } from './lookup'
import type { EffectModel, IssueModel, IssueTestStateModel } from './models'
import type { MobxPool } from './pool'

/** TRACKED: `undefined` while it is not here, and for a task whose project declares no tests. */
export function issueTests(
  pool: Pick<MobxPool, 'collections' | 'model' | 'tables'>,
  issueId: string,
): IssueTestStateModel | undefined {
  // The read is the hold. What is already here shows while the rest is on its way.
  pool.collections.held({ collection: 'issueTestState.ofIssue', args: { issueId }, part: 'main' })
  // Most tasks have none: looking one up by id would ask the server for it again.
  if (!pool.tables.issueTestState?.has(issueId)) return undefined
  return here(pool.model('issueTestState', issueId))
}

export type TestsTone = 'neutral' | 'success' | 'failure' | 'warning'

export interface IssueTestsView {
  /** "Tests not run", "Passed", "Failed", "Incomplete", "No tests ran". */
  readonly badge: string
  readonly tone: TestsTone
  /** "12 passed, 1 failed", or that the command reported none. */
  readonly counts: string | undefined
  /** The code is not the code that was tested. */
  readonly stale: string | undefined
  /** When the code was last found to be what was tested. An edit since then is not seen yet. */
  readonly comparedAt: string | undefined
  /** What else limits the result: what was missed, or not committed. */
  readonly notes: readonly string[]
  readonly failures: readonly IssueTestFailure[]
  /** Failures the record does not name. */
  readonly unnamed: number
  readonly commit: string | undefined
  /** The commit was not all that was tested. */
  readonly uncommitted: boolean
  readonly endedAt: string | undefined
  /** The end of the run's output, while its command record is here and it did not pass. */
  readonly output: string | undefined
  /** The run on its way, or why the last request ran nothing. */
  readonly command: { readonly record: EffectModel; readonly line: string } | undefined
  /** The tests can be asked for now. */
  readonly canRun: boolean
}

const BADGE = {
  'not-run': ['Tests not run', 'neutral'],
  passed: ['Passed', 'success'],
  failed: ['Failed', 'failure'],
  incomplete: ['Incomplete', 'warning'],
} as const

/** TRACKED: `undefined` when the page has nothing to say of tests. */
export function issueTestsView(
  pool: Pick<MobxPool, 'collections' | 'model' | 'tables'>,
  issue: IssueModel,
): IssueTestsView | undefined {
  const state = issueTests(pool, issue.id)
  const record = issue.commandStatus(testsRunStatus.kind)
  const run = state?.run
  const result = record?.result as { run?: { id?: string }; output?: string } | null | undefined
  // An ended command that tested something is told by the state; the rest by its own words.
  const line =
    record && (record.inFlight || (record.status !== 'succeeded' && !result?.run))
      ? record.statusText?.line
      : undefined
  if (!state && line === undefined) return undefined
  const [badge, tone] = BADGE[state?.verdict ?? 'not-run']
  const stale = run && testStaleText(run, state?.stale === true)
  const failed = run?.counts?.failed ?? 0
  return {
    badge: run?.incomplete === 'none-ran' && run.outcome === 'incomplete' ? 'No tests ran' : badge,
    // A pass of other code is not a pass of this code.
    tone: tone === 'success' && stale ? 'neutral' : tone,
    counts: run && (testCountsText(run) ?? 'The test command reported no counts'),
    stale,
    comparedAt: run && !stale ? state?.updatedAt : undefined,
    notes: run ? testRunNotes(run) : [],
    failures: run?.failures ?? [],
    unnamed: Math.max(0, failed - (run?.failures.length ?? 0)),
    commit: run?.commit?.slice(0, 7),
    uncommitted: run?.uncommitted === true,
    endedAt: run?.endedAt,
    output:
      run && run.outcome !== 'passed' && result?.run?.id === run.id ? result.output : undefined,
    command: record && line !== undefined ? { record, line } : undefined,
    canRun: !issue.deletedAt && issue.worktreePath != null && record?.inFlight !== true,
  }
}
