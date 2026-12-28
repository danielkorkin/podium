import type { Reading, SessionFeedActivity } from '@podium/client-core/live'
import { lastValue } from '@podium/client-core/live'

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
