// apps/daemon/src/discovery-worker.ts

import { parentPort } from 'node:worker_threads'
import type { ConversationDiscoveryCache } from '@podium/harness'
import { UsageScanCache } from '@podium/harness/inventory'
import {
  type ConversationPageInput,
  ConversationPages,
  type IndexRefreshJobInput,
  type MemoryBreakdownJobInput,
  openIndexCache,
  runIndexRefreshJob,
  runMemoryBreakdownJob,
} from './discovery-jobs'
import {
  type ReclaimDiskEstimateJobInput,
  runReclaimDiskEstimateJob,
} from './reclaim-disk-estimate'
import { runUsageHistoryJob, type UsageHistoryJobInput } from './usage-history'

export type WorkerJob =
  | { id: string; kind: 'memoryBreakdown'; input: MemoryBreakdownJobInput }
  | { id: string; kind: 'reclaimDiskEstimate'; input: ReclaimDiskEstimateJobInput }
  | { id: string; kind: 'indexRefresh'; input: IndexRefreshJobInput }
  | { id: string; kind: 'indexPage'; input: ConversationPageInput }
  | { id: string; kind: 'usageHistory'; input: UsageHistoryJobInput }
export type WorkerResult =
  | { id: string; ok: true; value: unknown }
  | { id: string; ok: false; error: string }

if (parentPort) {
  const port = parentPort
  // The worker owns discovery.db exclusively. Hold ONE long-lived cache across all
  // `indexRefresh` ticks (opened lazily from the first job's cachePath) so periodic
  // safety-net scans reuse one hydrated cache instead of issuing one SQLite lookup
  // per unchanged conversation (or leaking a connection) on every pass.
  const pages = new ConversationPages()
  let cache: ConversationDiscoveryCache | undefined
  // Transcripts are append-only: a second history read opens only the files that changed.
  const usageScans = new UsageScanCache()
  const indexCache = (input: IndexRefreshJobInput): ConversationDiscoveryCache => {
    if (!cache) cache = openIndexCache(input)
    return cache
  }
  port.on('message', async (job: WorkerJob) => {
    try {
      let value: unknown
      if (job.kind === 'memoryBreakdown') value = runMemoryBreakdownJob(job.input)
      else if (job.kind === 'reclaimDiskEstimate')
        value = await runReclaimDiskEstimateJob(job.input)
      else if (job.kind === 'indexRefresh') {
        const delta = await runIndexRefreshJob(job.input, indexCache(job.input))
        value =
          job.input.full && job.input.pageSize
            ? pages.first(job.id, delta, job.input.pageSize)
            : delta
      } else if (job.kind === 'indexPage') value = pages.next(job.input)
      else if (job.kind === 'usageHistory') value = await runUsageHistoryJob(job.input, usageScans)
      else throw new Error(`unknown job kind: ${(job as { kind: string }).kind}`)
      port.postMessage({ id: job.id, ok: true, value } satisfies WorkerResult)
    } catch (err) {
      port.postMessage({
        id: job.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies WorkerResult)
    }
  })
}
