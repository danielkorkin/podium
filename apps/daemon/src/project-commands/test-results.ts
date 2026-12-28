/**
 * THE RESULT FILES OF ONE TEST RUN (POD-13). A file counts only when the run wrote it: one that is
 * exactly as it was before the run is left from an earlier one, and is reported as missing.
 */
import { readFile, stat } from 'node:fs/promises'
import {
  type IssueTestFailure,
  type IssueTestRun,
  TEST_FAILURE_TEXT_MAX,
  TEST_FAILURES_MAX,
} from '@podium/model'
import { resolveInsideCheckout } from './checkout-path'
import { readJunit } from './junit'

/** A larger report is refused as unreadable: it is read whole. */
const RESULT_FILE_MAX_BYTES = 64 * 1024 * 1024

/** A command's result is at most 64 KB; the failures are the part of it that can grow. */
const FAILURES_MAX_BYTES = 36 * 1024

/** The first failures that fit in a command's result, their texts cut to the record's lengths. */
export function fittingFailures(failures: readonly IssueTestFailure[]): IssueTestFailure[] {
  const cut = (text: string): string => text.slice(0, TEST_FAILURE_TEXT_MAX)
  const kept: IssueTestFailure[] = []
  let bytes = 0
  for (const failure of failures) {
    const one: IssueTestFailure = {
      name: cut(failure.name),
      ...(failure.suite ? { suite: cut(failure.suite) } : {}),
      ...(failure.message ? { message: cut(failure.message) } : {}),
    }
    bytes += Buffer.byteLength(JSON.stringify(one))
    if (bytes > FAILURES_MAX_BYTES) break
    kept.push(one)
  }
  return kept
}

/** What tells two writes of a file apart; `undefined` when it is not there. */
async function writeMark(worktreePath: string, path: string): Promise<string | undefined> {
  const real = await resolveInsideCheckout(worktreePath, path)
  if (real === undefined) return undefined
  const found = await stat(real, { bigint: true }).catch(() => undefined)
  return found && `${found.ino} ${found.size} ${found.mtimeNs} ${found.ctimeNs}`
}

export type ResultMarks = ReadonlyMap<string, string | undefined>

export async function markResults(
  worktreePath: string,
  paths: readonly string[],
): Promise<ResultMarks> {
  const marks = new Map<string, string | undefined>()
  for (const path of paths) marks.set(path, await writeMark(worktreePath, path))
  return marks
}

export interface ReadResults {
  /** Absent when not one file could be read. */
  readonly counts?: NonNullable<IssueTestRun['counts']>
  readonly failures: readonly IssueTestFailure[]
  readonly missing: readonly string[]
}

/** Read every file the run wrote since `before`. */
export async function readResults(worktreePath: string, before: ResultMarks): Promise<ReadResults> {
  const counts = { passed: 0, failed: 0, skipped: 0 }
  const failures: IssueTestFailure[] = []
  const missing: string[] = []
  for (const [path, mark] of before) {
    const now = await writeMark(worktreePath, path)
    const real = now === undefined ? undefined : await resolveInsideCheckout(worktreePath, path)
    if (real === undefined || now === mark || (await stat(real)).size > RESULT_FILE_MAX_BYTES) {
      missing.push(path)
      continue
    }
    const report = readJunit(
      await readFile(real, 'utf8').catch(() => ''),
      TEST_FAILURES_MAX - failures.length,
    )
    if (!report) {
      missing.push(path)
      continue
    }
    counts.passed += report.passed
    counts.failed += report.failed
    counts.skipped += report.skipped
    failures.push(...report.failures)
  }
  return { ...(missing.length < before.size ? { counts } : {}), failures, missing }
}
