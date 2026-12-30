/**
 * What the usage sheet reads, replaced by canned answers (POD-1861).
 *
 * `UsageView` takes two things from the app: the request client, and the pool
 * whose live store holds the pushed week. This module stands in for both (see
 * vite.usage-harness.config.ts), which is enough to mount the WHOLE surface and
 * check the claim no section-in-isolation harness can: that every region ends on
 * ONE right edge.
 */

import { liveFixture } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { createPoolProjection } from '@podium/client-graph/runtime-pool'
import type { UsageBucketWire } from '@podium/model'
import { useMemo, useSyncExternalStore } from 'react'
import { TASK_ROWS } from './usage-tasks-fixture'

const HOUR_MS = 3_600_000

/** A week with a plausible shape: overnight runs, quiet hours, a busy peak. */
function buckets(): UsageBucketWire[] {
  const now = Date.now()
  const out: UsageBucketWire[] = []
  for (let h = 0; h < 7 * 24; h++) {
    const at = now - h * HOUR_MS
    const hourOfDay = new Date(at).getHours()
    // Quiet between 02:00 and 07:00, heaviest late afternoon.
    if (hourOfDay >= 2 && hourOfDay < 7 && h % 3 !== 0) continue
    const weight = 0.3 + Math.abs(Math.sin((hourOfDay / 24) * Math.PI * 2)) * 1.7
    const scale = weight * (1 + ((h * 37) % 11) / 11)
    out.push({
      hour: new Date(Math.floor(at / HOUR_MS) * HOUR_MS).toISOString(),
      model: h % 5 === 0 ? 'claude-fable-5' : h % 3 === 0 ? 'gpt-5.6-sol' : 'claude-opus-5',
      inputTokens: Math.round(90_000 * scale),
      outputTokens: Math.round(26_000 * scale),
      cacheReadTokens: Math.round(5_400_000 * scale),
      cacheCreationTokens: Math.round(240_000 * scale),
      messages: Math.round(22 * scale),
    })
  }
  return out
}

/** A hundred days before that, busy on some and silent on others. */
function history(): UsageBucketWire[] {
  const models = ['claude-opus-5', 'gpt-5.6-sol', 'claude-fable-5', 'grok-4.5', 'glm-5']
  const out: UsageBucketWire[] = []
  for (let day = 0; day < 103; day++) {
    if ((day * 7) % 5 === 0 || (day > 70 && day % 3 !== 0)) continue
    const at = new Date()
    at.setDate(at.getDate() - day)
    at.setHours(10, 0, 0, 0)
    models.forEach((model, i) => {
      if ((day + i) % (i + 1) !== 0) return
      const scale = (1 + ((day * 37 + i * 11) % 17)) / (1 + i * 2) / (1 + day / 60)
      out.push({
        hour: at.toISOString(),
        model,
        inputTokens: Math.round(900_000 * scale),
        outputTokens: Math.round(260_000 * scale),
        cacheReadTokens: Math.round(38_000_000 * scale),
        cacheCreationTokens: i === 1 ? 0 : Math.round(1_400_000 * scale),
        messages: Math.round(160 * scale),
      })
    })
  }
  return out
}

const pool = new MobxPool({ selectedIssueId: null, coarseNow: 0 })
liveFixture(pool).usage({
  hostname: 'harness',
  sampledAt: new Date().toISOString(),
  buckets: buckets(),
})

export const useWorklistPool = (): MobxPool => pool
export function useWorklistPoolProjection<T>(read: (pool: MobxPool) => T): T {
  const view = useMemo(() => createPoolProjection(pool, read), [read])
  return useSyncExternalStore(view.subscribe, view.getSnapshot)
}

const client = {
  usage: { history: { query: async () => ({ hostname: 'harness', buckets: history() }) } },
  quota: { history: { query: async () => [] } },
  cost: { tasks: { query: async () => TASK_ROWS } },
}
export const useRequestClient = (): typeof client => client
