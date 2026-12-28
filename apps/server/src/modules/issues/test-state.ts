/**
 * WHAT A TASK SAYS OF ITS TESTS (POD-13): one row per issue, from two reports of its machine.
 *
 * - The end of a `tests.run` command replaces the last run.
 * - The git state probe says whether the project declares tests, and whether the worktree still
 *   holds the code of the last run. It runs when a turn ends, a commit is made or the parent
 *   branch moves, so an edit made during a turn shows at its end.
 *
 * No row: the project declares no tests and none ran. An answer about an earlier run is dropped:
 * the run it compared is no longer the last one.
 */
import { asIssueId, type IssueId, type IssueTestRun, type IssueTestState } from '@podium/model'
import type { WriteScope } from '@podium/sync'
import type { IssueRow, SessionStore } from '../../store'

/** What the probe is asked about the last run, and which run that is. */
export interface AskedTests {
  readonly runId: string
  readonly request: { readonly tree: string; readonly without: string[] }
}

/** What the machine answered with the git state; absent from an older daemon. */
export interface ReportedTests {
  readonly declared: boolean
  readonly stale?: boolean | undefined
}

/** The question for the probe of an issue whose last run knows its code. */
export async function testsToAsk(
  store: SessionStore,
  issueId: string,
): Promise<AskedTests | undefined> {
  const run = (await store.issues.tests.get(issueId))?.run
  if (!run?.tree) return undefined
  return { runId: run.id, request: { tree: run.tree, without: [...run.results] } }
}

type Commit = <T>(write: (scope: WriteScope) => Promise<T>) => Promise<T>

/** Save what the probe said. Nothing is written when nothing changed. */
export async function saveReportedTests(
  store: SessionStore,
  commit: Commit,
  issue: Pick<IssueRow, 'id' | 'repoId' | 'ownerUserId'>,
  asked: AskedTests | undefined,
  reported: ReportedTests,
  now: string,
): Promise<void> {
  const id = asIssueId(issue.id)
  // The owner's own test command counts too: the machine reads the committed file only.
  const declared =
    reported.declared ||
    (issue.ownerUserId && issue.repoId
      ? (await store.projectCommands.overrides(issue.ownerUserId, issue.repoId))?.test !== undefined
      : false)
  const next = (held: IssueTestState | undefined): IssueTestState | undefined => {
    if (!held?.run) return declared ? (held ?? { id, updatedAt: now }) : undefined
    if (reported.stale === undefined || held.run.id !== asked?.runId) return held
    if (reported.stale === (held.stale === true)) return held
    const { stale: _stale, ...rest } = held
    return { ...rest, ...(reported.stale ? { stale: true } : {}), updatedAt: now }
  }
  const held = await store.issues.tests.get(id)
  if (next(held) === held) return
  await commit(async (scope) => {
    // Read again in the write: a run may have ended since.
    const current = await store.issues.tests.get(id)
    const state = next(current)
    if (state === current) return
    if (state) await store.issues.tests.save(scope, state)
    else await store.issues.tests.remove(scope, id)
  })
}

/** A test run ended: it is the issue's last one now. */
export async function saveTestRun(
  store: SessionStore,
  scope: WriteScope,
  id: IssueId,
  run: IssueTestRun,
  now: string,
): Promise<void> {
  await store.issues.tests.save(scope, {
    id,
    run,
    // What changed while the tests ran was not all tested.
    ...(run.changed?.length ? { stale: true } : {}),
    updatedAt: now,
  })
}
