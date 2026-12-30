import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UsageScanCache } from '@podium/harness/inventory'
import type { UsageBucketWire } from '@podium/model'
import { describe, expect, it } from 'vitest'
import { foldToLocalDays, runUsageHistoryJob } from './usage-history'

const bucket = (hour: string, model = 'claude-opus-5'): UsageBucketWire => ({
  hour,
  model,
  inputTokens: 1,
  outputTokens: 2,
  cacheReadTokens: 3,
  cacheCreationTokens: 4,
  messages: 1,
})

describe('usage history', () => {
  it("cuts days at the reader's midnight and names each by its first active hour", () => {
    // 03:00Z on the 2nd is still the 1st in New York.
    const hours = [
      bucket('2026-11-02T15:00:00.000Z'),
      bucket('2026-11-02T03:00:00.000Z'),
      bucket('2026-11-01T18:00:00.000Z'),
    ]
    expect(foldToLocalDays(hours, 'America/New_York').map((b) => [b.hour, b.inputTokens])).toEqual([
      ['2026-11-01T18:00:00.000Z', 2],
      ['2026-11-02T15:00:00.000Z', 1],
    ])
    expect(foldToLocalDays(hours, 'UTC').map((b) => [b.hour, b.inputTokens])).toEqual([
      ['2026-11-01T18:00:00.000Z', 1],
      ['2026-11-02T03:00:00.000Z', 2],
    ])
  })

  it('keeps models apart in a day, and still answers for a zone it does not know', () => {
    const hours = [bucket('2026-11-01T10:00:00.000Z', 'a'), bucket('2026-11-01T12:00:00.000Z', 'b')]
    const days = foldToLocalDays(hours, 'Not/AZone')
    expect(days.map((b) => b.model).sort()).toEqual(['a', 'b'])
    expect(new Set(days.map((b) => b.hour)).size).toBe(1)
  })

  it('reads a transcript far older than the week', async () => {
    const home = await mkdtemp(join(tmpdir(), 'usage-history-'))
    try {
      const dir = join(home, '.claude', 'projects', '-old')
      await mkdir(dir, { recursive: true })
      await writeFile(
        join(dir, 'old.jsonl'),
        `${JSON.stringify({
          type: 'assistant',
          timestamp: '2025-02-01T10:15:00.000Z',
          requestId: 'old-1',
          message: { model: 'claude-opus-5', usage: { input_tokens: 5, output_tokens: 7 } },
        })}\n`,
      )
      const buckets = await runUsageHistoryJob({ homeDir: home, env: {} }, new UsageScanCache())
      expect(buckets).toMatchObject([{ hour: '2025-02-01T10:00:00.000Z', inputTokens: 5 }])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
