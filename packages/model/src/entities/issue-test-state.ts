/**
 * THE TESTS OF A TASK'S WORKTREE, AS PODIUM SAW THEM RUN (POD-13).
 *
 * Written by the server from two reports of the task's machine and nothing else: the end of a
 * `tests.run` command, and the git state probe. An agent's own words never reach it. One synced
 * record per task whose project declares a test command, so no record means "nothing to show" and a
 * record without `run` means "tests not run".
 */
import { z } from 'zod'
import { IssueIdField } from '../ids'
import { boundedArray } from '../wire-bounds'

/** The most failing tests a run names; `counts.failed` counts them all. */
export const TEST_FAILURES_MAX = 50
/** The longest name, suite or message of one failing test. */
export const TEST_FAILURE_TEXT_MAX = 300
/** The most files named as changed while the tests ran. */
export const TEST_CHANGED_FILES_MAX = 5

export const IssueTestFailure = z.object({
  name: z.string().max(TEST_FAILURE_TEXT_MAX),
  /** The suite, class or file the report puts it in. */
  suite: z.string().max(TEST_FAILURE_TEXT_MAX).optional(),
  message: z.string().max(TEST_FAILURE_TEXT_MAX).optional(),
})
export type IssueTestFailure = z.infer<typeof IssueTestFailure>

/** Why a run says nothing about the whole of the tests. */
export const IssueTestIncompleteReason = z.enum([
  /** A person or an agent stopped it. */
  'stopped',
  'timed-out',
  /** Podium on the machine restarted while it ran. */
  'interrupted',
  /** A declared result file was not written by this run, or does not read. */
  'results-missing',
  'none-ran',
])
export type IssueTestIncompleteReason = z.infer<typeof IssueTestIncompleteReason>

export const IssueTestRun = z.object({
  /** The machine command that ran it. */
  id: z.string().max(512),
  /** `failed` whenever a test is known to have failed, also when the run did not finish. */
  outcome: z.enum(['passed', 'failed', 'incomplete']),
  incomplete: IssueTestIncompleteReason.optional(),
  /** From the result files. Absent when the project declares none, or none could be read. */
  counts: z
    .object({
      passed: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
    })
    .optional(),
  failures: boundedArray(IssueTestFailure, TEST_FAILURES_MAX),
  /** The result files the project declares. They are written by the tests, so no part of `tree`. */
  results: boundedArray(z.string().max(1024), 50),
  /** The ones this run did not write, or that do not read. */
  missing: boundedArray(z.string().max(1024), 50).optional(),
  /** Of the line that failed. */
  exitCode: z.number().int().optional(),
  /** The commit the worktree was on when the run began. */
  commit: z.string().max(128).optional(),
  /** The tested files also held changes that were not in `commit`. */
  uncommitted: z.boolean().optional(),
  /** The git tree of the files as the run began: equal trees are equal code. */
  tree: z.string().max(128).optional(),
  /** Files that changed while the tests ran, so the result is of neither state for certain. */
  changed: boundedArray(z.string().max(1024), TEST_CHANGED_FILES_MAX).optional(),
  startedAt: z.string().max(64).optional(),
  endedAt: z.string().max(64),
})
export type IssueTestRun = z.infer<typeof IssueTestRun>

export const IssueTestState = z.object({
  id: IssueIdField,
  run: IssueTestRun.optional(),
  /** The code is no longer what `run` tested. Absent while it is, or when nobody could compare. */
  stale: z.boolean().optional(),
  updatedAt: z.string(),
})
export type IssueTestState = z.infer<typeof IssueTestState>

/** What a task's tests come to, for a badge. */
export type IssueTestVerdict = 'not-run' | 'passed' | 'failed' | 'incomplete'
export const issueTestVerdict = (state: Pick<IssueTestState, 'run'>): IssueTestVerdict =>
  state.run?.outcome ?? 'not-run'
