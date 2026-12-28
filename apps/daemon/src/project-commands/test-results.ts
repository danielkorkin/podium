/**
 * THE RESULT FILES OF ONE TEST RUN (POD-13). A file counts only when the run wrote it: one that is
 * exactly as it was before the run is left from an earlier one, and is reported as missing.
 */
import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { type IssueTestFailure, type IssueTestRun, TEST_FAILURES_MAX } from '@podium/model'
import { resolveInsideCheckout } from './checkout-path'
import { readJunit } from './junit'

/** A larger report is refused as unreadable: it is read whole. */
const RESULT_FILE_MAX_BYTES = 16 * 1024 * 1024

/** A command's result is at most 64 KB; the failures are the part of it that can grow. */
const FAILURES_MAX_BYTES = 36 * 1024

/** The first failures that fit in a command's result; the counts tell how many there were. */
export function fittingFailures(failures: readonly IssueTestFailure[]): IssueTestFailure[] {
  const kept: IssueTestFailure[] = []
  let bytes = 0
  for (const failure of failures) {
    bytes += Buffer.byteLength(JSON.stringify(failure))
    if (bytes > FAILURES_MAX_BYTES) break
    kept.push(failure)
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
  /** A file's totals state a failure that it does not name. */
  readonly stated: boolean
}

/**
 * The text of a plain file inside the checkout. Opened once and judged by its handle, so what was
 * checked is what is read; a pipe put in its place never blocks.
 */
async function readInside(worktreePath: string, path: string): Promise<string | undefined> {
  const real = await resolveInsideCheckout(worktreePath, path)
  if (real === undefined) return undefined
  const file = await open(
    real,
    // Absent on Windows.
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  ).catch(() => undefined)
  if (!file) return undefined
  try {
    const opened = await file.stat({ bigint: true })
    if (!opened.isFile() || opened.size > BigInt(RESULT_FILE_MAX_BYTES)) return undefined
    // A folder on the way may have become a link since the path was resolved.
    const again = await resolveInsideCheckout(worktreePath, path)
    const named = again === undefined ? undefined : await stat(again, { bigint: true })
    if (named?.ino !== opened.ino || named.dev !== opened.dev) return undefined
    const bytes = Buffer.alloc(Number(opened.size))
    let at = 0
    while (at < bytes.length) {
      const { bytesRead } = await file.read(bytes, at, bytes.length - at, at)
      if (bytesRead === 0) break
      at += bytesRead
    }
    return bytes.toString('utf8', 0, at)
  } catch {
    return undefined
  } finally {
    await file.close()
  }
}

/** Read every file the run wrote since `before`. */
export async function readResults(
  worktreePath: string,
  before: ResultMarks,
  clean?: (text: string) => string,
): Promise<ReadResults> {
  let stated = false
  const counts = { passed: 0, failed: 0, skipped: 0 }
  const failures: IssueTestFailure[] = []
  const missing: string[] = []
  for (const [path, mark] of before) {
    const now = await writeMark(worktreePath, path)
    const text =
      now === undefined || now === mark ? undefined : await readInside(worktreePath, path)
    const report =
      text === undefined ? undefined : readJunit(text, TEST_FAILURES_MAX - failures.length, clean)
    if (!report) {
      missing.push(path)
      continue
    }
    stated ||= report.stated
    counts.passed += report.passed
    counts.failed += report.failed
    counts.skipped += report.skipped
    failures.push(...report.failures)
  }
  return { ...(missing.length < before.size ? { counts } : {}), failures, missing, stated }
}
