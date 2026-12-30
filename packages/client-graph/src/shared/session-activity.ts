import type { Reading, SessionFeedActivity } from '@podium/client-core/live'
import { lastValue } from '@podium/client-core/live'
import { machinePathAncestors, machinePathKey, machinePathSeparator } from '@podium/model/browser'

/** Scalar history question. Storage can answer the same maximum without
 * exposing session rows or a history map to its caller. */
export interface SessionActivityQuestion {
  kind: 'commandRootActivity'
  roots: readonly string[]
  match?: 'within' | 'exact'
  /** Setup usage excludes shells; ordinary launch recency includes them. */
  agentsOnly?: boolean
  excluded?: readonly string[] | ReadonlySet<string>
}

/** The same folder keys must be filed and notified. POSIX identity is literal,
 * but both /repo and /repo/ contain /repo/src, and / contains absolute paths. */
export function sessionActivityRoots(cwd: string): string[] {
  if (machinePathSeparator(cwd) === '\\') return machinePathAncestors(machinePathKey(cwd))
  const roots = new Set([cwd])
  for (let at = cwd.indexOf('/'); at >= 0; at = cwd.indexOf('/', at + 1)) {
    if (at > 0) roots.add(cwd.slice(0, at))
    roots.add(cwd.slice(0, at + 1))
  }
  return [...roots]
}

/**
 * When a session was last active (epoch ms): the newer of its record's
 * `lastActiveAt` and the activity reading's time, live or last known, so it
 * never goes back because a reading went unknown (POD-8048).
 */
export function sessionActivityTimeMs(
  lastActiveAt: string | null | undefined,
  reading: Reading<SessionFeedActivity> | undefined,
): number | null {
  const times = [lastActiveAt, lastValue(reading)?.activityAt]
    .map((stamp) => Date.parse(stamp ?? ''))
    .filter(Number.isFinite)
  return times.length > 0 ? Math.max(...times) : null
}

/**
 * {@link sessionActivityTimeMs} as ISO 8601. The record's own string while it
 * is the newer, so a reading at or behind it changes nothing; `''` when neither
 * parses.
 */
export function sessionActivityAtOf(
  lastActiveAt: string | null | undefined,
  reading: Reading<SessionFeedActivity> | undefined,
): string {
  const ms = sessionActivityTimeMs(lastActiveAt, reading)
  const record = lastActiveAt ?? ''
  if (ms === null) return record
  return Date.parse(record) === ms ? record : new Date(ms).toISOString()
}
