import { describe, expect, it } from 'vitest'
import {
  isUsageLimitError,
  isUsageLimitText,
  usageLimitResetAt,
  usageLimitStop,
} from './usage-limit'

describe('a used-up plan, told apart from a short limit', () => {
  it.each([
    // Captured from Claude Code transcripts, all reported as `rate_limit`.
    "You've hit your 5-hour limit · resets 4am (America/New_York)",
    "You've hit your session limit · resets 5am (America/New_York)",
    // Built from the wordings in the harnesses' programs.
    "You've hit your session limit · resets 3:45pm (America/New_York)",
    'You’ve hit your usage limit. Visit https://example.com or try again at 8:42 PM.',
    "You've hit your weekly limit · resets Mon 12:00am",
    "You've hit your Opus limit · resets 3pm",
    "You've hit your org's monthly spend limit",
    "You've hit your limit · resets 3pm",
    "You're out of extra usage · resets 3pm",
    'Claude usage limit reached.',
    'openai-responses 429: subscription_sharing_usage_limit_exceeded',
    'insufficient_quota: You exceeded your current quota, please check your plan',
  ])('is used up: %s', (text) => {
    expect(isUsageLimitText(text)).toBe(true)
  })

  it.each([
    'Server is temporarily limiting requests (not your usage limit)',
    'unexpected status 429 Too Many Requests',
    'rate limit exceeded',
    'Overloaded',
    'You exceeded your current quota: 15 requests per minute',
    'I added a test for the usage limit banner.',
    '',
    undefined,
  ])('is not: %s', (text) => {
    expect(isUsageLimitText(text)).toBe(false)
  })

  it('reads an older machine’s retryable rate_limit by its sentence', () => {
    const detail = "You've hit your session limit · resets 3pm"
    expect(isUsageLimitError({ class: 'rate_limit', detail })).toBe(true)
    expect(isUsageLimitError({ class: 'rate_limit' })).toBe(false)
    expect(isUsageLimitError({ class: 'usage_limit' })).toBe(true)
    expect(isUsageLimitError({ class: 'overloaded', detail })).toBe(false)
    expect(isUsageLimitError(undefined)).toBe(false)
  })
})

describe('when the provider says the plan resets', () => {
  const at = (text: string, since: string) => {
    const reset = usageLimitResetAt(text, Date.parse(since))
    return reset === undefined ? undefined : new Date(reset).toISOString()
  }
  it.each([
    // 21:10 in New York: 4am is the next morning.
    ['resets 4am (America/New_York)', '2026-12-28T02:10:00Z', '2026-12-28T09:00:00.000Z'],
    // 01:10 in New York: 4am is today.
    ['resets 4am (America/New_York)', '2026-12-28T06:10:00Z', '2026-12-28T09:00:00.000Z'],
    ['resets 3:45pm (Asia/Kolkata)', '2026-12-28T06:10:00Z', '2026-12-28T10:15:00.000Z'],
    // 2026-12-28 is a Monday.
    ['resets Mon 12:00am (UTC)', '2026-12-28T06:10:00Z', '2027-01-04T00:00:00.000Z'],
    ['resets Thu 9am (UTC)', '2026-12-28T06:10:00Z', '2026-12-31T09:00:00.000Z'],
    ['resets Jan 2, 5am (UTC)', '2026-12-28T06:10:00Z', '2027-01-02T05:00:00.000Z'],
    ['resets Dec 30 at 5pm (UTC)', '2026-12-28T06:10:00Z', '2026-12-30T17:00:00.000Z'],
    // The clocks go forward in New York on 2027-03-14.
    ['resets 4am (America/New_York)', '2027-03-14T05:30:00Z', '2027-03-14T08:00:00.000Z'],
  ])('%s, stopped at %s', (text, since, reset) => {
    expect(at(`You've hit your limit · ${text}`, since)).toBe(reset)
  })

  it.each([
    "You've hit your Opus limit · resets 3pm",
    'try again at 8:42 PM.',
    'resets 4am (Nowhere/Special)',
    'resets 14am (UTC)',
    '',
  ])('gives no time it would have to guess: %s', (text) => {
    expect(at(text, '2026-12-28T06:10:00Z')).toBeUndefined()
  })
})

describe('the stop a session is in', () => {
  const since = '2026-12-28T06:10:00.000Z'
  it('is an errored turn on a used-up plan', () => {
    const detail = "You've hit your session limit · resets 5am (America/New_York)"
    expect(
      usageLimitStop({
        phase: 'errored',
        since,
        error: { class: 'rate_limit', retryable: true, detail },
      }),
    ).toEqual({ since, text: detail, menu: false })
  })
  it('is not an overload, a short limit or a plain question', () => {
    const errored = (error: { class: string; retryable: boolean; detail?: string }) =>
      usageLimitStop({ phase: 'errored', since, error })
    expect(errored({ class: 'overloaded', retryable: true, detail: 'Overloaded' })).toBeUndefined()
    expect(errored({ class: 'rate_limit', retryable: true, detail: '429' })).toBeUndefined()
    expect(
      usageLimitStop({
        phase: 'needs_user',
        since,
        need: { kind: 'question', summary: 'Which one?' },
      }),
    ).toBeUndefined()
    expect(usageLimitStop({ phase: 'idle', since })).toBeUndefined()
  })
  it('is Codex’s own menu, marked as one', () => {
    const summary = "You've hit your usage limit (try again at 8:42 PM)"
    expect(
      usageLimitStop({ phase: 'needs_user', since, need: { kind: 'question', summary } }),
    ).toEqual({ since, text: summary, menu: true })
  })
})
