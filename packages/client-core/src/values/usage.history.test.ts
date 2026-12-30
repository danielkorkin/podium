import type { UsageBucketWire } from '@podium/model'
import { describe, expect, it } from 'vitest'
import {
  formatUsageDateRange,
  startOfLocalDay,
  usageHistory,
  usageHistoryColumns,
  usageSummary,
} from './usage'

const NOW = new Date(2026, 11, 30, 15, 20).getTime()
const at = (daysAgo: number, model = 'claude-opus-5'): UsageBucketWire => {
  const day = new Date(NOW)
  day.setDate(day.getDate() - daysAgo)
  day.setMinutes(0, 0, 0)
  return {
    hour: day.toISOString(),
    model,
    inputTokens: 1_000,
    outputTokens: 2_000,
    cacheReadTokens: 30_000,
    cacheCreationTokens: 4_000,
    messages: 2,
  }
}

describe('usageHistory', () => {
  it('runs from the first active day to today, quiet days included', () => {
    const view = usageHistory([at(40), at(3), at(0, 'gpt-5.6-sol')], NOW)
    expect(view.days).toHaveLength(41)
    expect(view.days.at(-1)?.startMs).toBe(startOfLocalDay(NOW))
    expect(view.activeDayCount).toBe(3)
    expect(view.total.messages).toBe(6)
    expect(view.days.reduce((n, d) => n + d.estCostUsd, 0)).toBeCloseTo(view.total.estCostUsd)
    expect(Object.keys(view.days.at(-1)!.providers)).toEqual(['openai'])
    expect(formatUsageDateRange(view.days)).toBe('Nov 20 – Dec 30, 2026')
  })

  it('states the sheet’s own week when cut to the week', () => {
    const buckets = [at(40), at(6), at(3), at(0, 'gpt-5.6-sol')]
    const week = usageHistory(buckets, NOW, 'week')
    const sheet = usageSummary(buckets, NOW)
    expect(week.total).toEqual(sheet.week)
    expect(week.models).toEqual(sheet.models)
    expect(week.composition).toEqual(sheet.composition)
    expect(week.days.map((d) => d.totalTokens)).toEqual(sheet.days.map((d) => d.totalTokens))
  })

  it('is empty, not one blank day, when nothing ever ran', () => {
    expect(usageHistory([], NOW).days).toEqual([])
  })

  it('draws weeks once there are too many days, and loses nothing doing it', () => {
    expect(usageHistoryColumns(usageHistory([at(90)], NOW).days).step).toBe('day')
    const view = usageHistory([at(400), at(200), at(0)], NOW)
    const { step, columns } = usageHistoryColumns(view.days)
    expect(step).toBe('week')
    expect(columns).toHaveLength(Math.ceil(401 / 7))
    expect(columns.reduce((n, c) => n + c.totalTokens, 0)).toBe(view.total.totalTokens)
  })
})
