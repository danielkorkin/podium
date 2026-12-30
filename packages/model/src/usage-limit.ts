/**
 * A USED-UP PLAN, TOLD APART FROM A SHORT LIMIT (POD-20).
 *
 * Providers answer both "you sent too much this minute" and "your plan is used up" as a rate
 * limit (HTTP 429, Claude Code's `rate_limit`). The first clears by itself in seconds, so a retry
 * is right. The second lasts until a reset that is hours or days away, so a retry only types into
 * a session that cannot answer. The class does not say which one it is; the provider's own
 * sentence does.
 */

import type { AgentState } from './entities/agent-state'
import type { AgentError } from './entities/session'

/** Wording that names a short limit even though it contains the words of a used-up plan. */
const SHORT_LIMIT = /not your usage limit|per[- ]minute|per[- ]second|temporarily limiting/i

/**
 * Claude Code 2.1.358: "You've hit your session limit", "… weekly limit", "… Opus limit",
 * "… org's monthly spend limit", "You're out of extra usage", "… out of usage credits".
 * Codex 0.155: "You've hit your usage limit". OpenAI: `usage_limit_exceeded`,
 * `insufficient_quota`, "You exceeded your current quota". Grok: "usage balance exhausted".
 */
const USED_UP: readonly RegExp[] = [
  /you(?:['’]ve| have) hit your (?:[\w'’-]+ ){0,4}limit\b/i,
  /(?:\b|_)(?:usage|session|weekly|monthly|spend|5-hour)[ _-]limit(?:[ _-](?:was |is |has been )?(?:reached|exceeded|hit))/i,
  /\bout of (?:extra usage|usage credits)\b/i,
  /\busage balance exhausted\b/i,
  /\bquota (?:is )?exhausted\b/i,
  /\binsufficient_quota\b/i,
  /\bexceeded your current quota\b/i,
]

/** Whether a provider's failure text says the plan is used up, not that a short limit was met. */
export function isUsageLimitText(text: string | undefined): boolean {
  if (!text || SHORT_LIMIT.test(text)) return false
  return USED_UP.some((pattern) => pattern.test(text))
}

/** Classes whose text decides, because the harness uses them for a short limit too. */
const AMBIGUOUS_CLASS = /^(?:rate[_-]limit|unknown|provider(?:[_-]error)?)$/i

/**
 * Whether an agent's error is a used-up plan. Reads the text too, so an error an older machine
 * reported as a retryable `rate_limit` is still recognised.
 */
export function isUsageLimitError(
  error: Pick<AgentError, 'class' | 'detail'> | undefined,
): boolean {
  if (!error) return false
  if (error.class === 'usage_limit') return true
  return AMBIGUOUS_CLASS.test(error.class) && isUsageLimitText(error.detail)
}

/** A session that stopped because its plan is used up. */
export interface UsageLimitStop {
  /** When it stopped (`AgentState.since`): names this stop among a session's stops. */
  readonly since: string
  /** The provider's own sentence, where the harness passed it on. */
  readonly text?: string
  /** The harness shows its own menu, so a typed message would answer the menu. */
  readonly menu: boolean
}

/** The usage-limit stop a session is in now, if it is in one. */
export function usageLimitStop(
  state: Pick<AgentState, 'state' | 'since' | 'error' | 'need'> | null | undefined,
): UsageLimitStop | undefined {
  if (!state) return undefined
  if (state.state === 'error' && isUsageLimitError(state.error)) {
    const text = state.error?.detail
    return { since: state.since, ...(text ? { text } : {}), menu: false }
  }
  // Codex's terminal shows a menu when the plan is used up; its question holds the sentence.
  if (state.state === 'blocked') {
    const text = [
      state.need?.summary,
      ...(state.need?.interview?.questions ?? []).map((q) => q.question),
    ].find((candidate) => isUsageLimitText(candidate))
    if (text) return { since: state.since, text, menu: true }
  }
  return undefined
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DAY_MS = 86_400_000

/**
 * "resets 4am (America/New_York)", "resets Mon 12:00am (…)", "resets Dec 30, 5am (…)". The zone is
 * required: without it the clock time could be any of 24 hours, and a guess is not shown.
 */
const RESETS =
  /\bresets?\s+(?:at\s+)?(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s+(?:at\s+)?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:,?\s+\d{4})?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*\(([\w+-]+(?:\/[\w+-]+)*)\)/i

interface WallClock {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
}

/** The clock on the wall in `zone` at `at`; undefined for a zone this runtime does not know. */
function wallClock(at: number, zone: string): WallClock | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(at)
    const read = (type: string) => Number(parts.find((part) => part.type === type)?.value)
    return {
      year: read('year'),
      month: read('month') - 1,
      day: read('day'),
      hour: read('hour'),
      minute: read('minute'),
    }
  } catch {
    return undefined
  }
}

const asUtc = (clock: WallClock): number =>
  Date.UTC(clock.year, clock.month, clock.day, clock.hour, clock.minute)

/** The instant at which `zone`'s wall clock reads `clock`. Two passes settle a clock change. */
function instantOf(clock: WallClock, zone: string): number | undefined {
  let at = asUtc(clock)
  for (let pass = 0; pass < 2; pass++) {
    const shown = wallClock(at, zone)
    if (!shown) return undefined
    at += asUtc(clock) - asUtc(shown)
  }
  return at
}

/**
 * When the provider's sentence says the plan resets: the first such moment after `since` (epoch
 * milliseconds). Undefined when the sentence gives no time, or a time with no zone.
 */
export function usageLimitResetAt(text: string | undefined, since: number): number | undefined {
  const match = text ? RESETS.exec(text) : null
  if (!match || !Number.isFinite(since)) return undefined
  const [, weekday, month, date, hourText, minuteText, half, zone] = match
  const hour12 = Number(hourText)
  const minute = Number(minuteText ?? 0)
  if (!zone || hour12 < 1 || hour12 > 12 || minute > 59) return undefined
  const today = wallClock(since, zone)
  if (!today) return undefined
  const hour = (hour12 % 12) + (half?.toLowerCase() === 'pm' ? 12 : 0)
  if (month) {
    const named = { month: MONTHS.indexOf(month.toLowerCase()), day: Number(date), hour, minute }
    const thisYear = instantOf({ year: today.year, ...named }, zone)
    if (thisYear === undefined || thisYear > since) return thisYear
    return instantOf({ year: today.year + 1, ...named }, zone)
  }
  const midnight = Date.UTC(today.year, today.month, today.day)
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = new Date(midnight + ahead * DAY_MS)
    if (weekday && day.getUTCDay() !== WEEKDAYS.indexOf(weekday.toLowerCase())) continue
    const at = instantOf(
      {
        year: day.getUTCFullYear(),
        month: day.getUTCMonth(),
        day: day.getUTCDate(),
        hour,
        minute,
      },
      zone,
    )
    if (at === undefined || at > since) return at
  }
  return undefined
}
