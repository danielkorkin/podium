import { type UsageHistoryView, usageHistory } from '@podium/client-core/values'
import type { UsageBucketWire } from '@podium/model/browser'
import { useMemo } from 'react'
import type { Trpc } from '@/app/trpc'
import { useAnswerQuery } from '@/lib/use-answer-query'

export interface UsageHistoryFeed {
  /** Null until this opening has had an answer. */
  buckets: UsageBucketWire[] | null
  view: UsageHistoryView | null
  fetchedAt: number | null
  failed: boolean
  /** Why it failed, written for a person. */
  error: string | null
  retry: () => void
}

/** All-time usage, asked for only while the sheet shows it: it reads every
 *  transcript on the machine. */
export function useUsageHistory(trpc: Trpc, enabled: boolean): UsageHistoryFeed {
  const query = useAnswerQuery({
    key: 'usage.history',
    enabled,
    read: () =>
      trpc.usage.history.query({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  })
  const buckets = query.data?.buckets ?? null
  const view = useMemo(() => (buckets ? usageHistory(buckets, Date.now()) : null), [buckets])
  return {
    buckets,
    view,
    fetchedAt: query.fetchedAt,
    failed: query.failed,
    error: query.error,
    retry: query.refresh,
  }
}
