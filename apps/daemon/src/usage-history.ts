import {
  type AccountReadScope,
  scanHostUsageSources,
  type UsageScanCache,
} from '@podium/harness/inventory'
import { mergeBuckets, type UsageBucketWire } from '@podium/model'

export type UsageHistoryJobInput = Pick<AccountReadScope, 'homeDir' | 'env' | 'homeDirs'>

/** Every usage record the account's transcripts still hold, by hour and model. */
export async function runUsageHistoryJob(
  input: UsageHistoryJobInput,
  cache: UsageScanCache,
): Promise<UsageBucketWire[]> {
  return (await scanHostUsageSources({ ...input, sinceMs: 0, cache })).buckets
}

function dayFormat(timeZone: string): Intl.DateTimeFormat {
  const parts = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
  try {
    return new Intl.DateTimeFormat('en-CA', { ...parts, timeZone })
  } catch {
    // A zone this runtime does not know still gets days, only cut at UTC midnight.
    return new Intl.DateTimeFormat('en-CA', { ...parts, timeZone: 'UTC' })
  }
}

/**
 * Hours folded to local days, which keeps years of history inside one answer. A
 * day is named by its first active hour rather than by midnight, so no reader has
 * to turn a date back into an instant.
 */
export function foldToLocalDays(
  buckets: readonly UsageBucketWire[],
  timeZone: string,
): UsageBucketWire[] {
  const format = dayFormat(timeZone)
  const firstHour = new Map<string, string>()
  const sorted = [...buckets].sort((a, b) => a.hour.localeCompare(b.hour))
  return mergeBuckets(
    sorted.map((bucket) => {
      const day = format.format(new Date(bucket.hour))
      const hour = firstHour.get(day) ?? bucket.hour
      firstHour.set(day, hour)
      return { ...bucket, hour }
    }),
  )
}
