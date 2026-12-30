/**
 * IS THE OVERSEER ABLE TO WORK (POD-247)? Nobody sits at it, so nobody but Podium notices when it
 * hangs. Judged from rows at every look:
 *
 * - its last turn failed, or it asks something Podium cannot answer: STUCK, at once;
 * - messages wait for it and nothing happened for {@link SILENT_AFTER_MS}, counted from the oldest
 *   of them or its last activity: STUCK. A long turn that shows activity is not, and neither is
 *   one that nothing waits for;
 * - its PLAN is used up: it waits for the reset, and is stuck only when it does not go on then.
 *
 * The look interrupts a stuck one once and, when that turn is over, tells it to go on; still stuck
 * {@link RESCUE_TAKES_MS} later, it is replaced. A turn that failed is over: that one is told at once.
 */
import { agentActivityAt, isAgentComputing, type SessionId, usageLimitStop } from '@podium/model'
import type { ApiServices } from '../../api-services'
import type { SessionRow, SessionStore } from '../../store'
import { RESET_MARGIN_MS } from '../sessions/after-limit'
import type { Trouble } from './watch-state'

/** Messages wait and nothing happens for this long: it hangs. */
export const SILENT_AFTER_MS = 10 * 60_000
/** What an overseer that was told to go on gets for it, and an interrupt to end the turn. */
export const RESCUE_TAKES_MS = 2 * 60_000
/** After the reset a session may continue by itself (`sessions/after-limit.ts`): that comes first. */
export const PLAN_GOES_ON_MS = RESET_MARGIN_MS + 60_000
/** With no reset known, it is tried again this long after each stop. */
export const PLAN_UNKNOWN_MS = 60 * 60_000

export type Diagnosis = Pick<Trouble, 'why' | 'stop' | 'until'> & {
  readonly kind: 'stuck' | 'plan'
}

export interface Examined {
  readonly store: SessionStore
  readonly services: Pick<ApiServices, 'afterLimit'>
  readonly row: SessionRow
  /** Why a prompt of its own cannot be answered, when one cannot. */
  readonly unanswerable: string | undefined
  /** What the last look found of this session. */
  readonly before: Trouble | undefined
  readonly now: number
}

/** What keeps this overseer from working, or undefined. */
export async function diagnose(examined: Examined): Promise<Diagnosis | undefined> {
  const { store, row, unanswerable, before, now } = examined
  const plan = usageLimitStop(row.agentState)
  if (plan) return await judgePlan(examined, plan.since)
  if (row.agentState?.phase === 'errored') return { kind: 'stuck', why: 'its last turn failed' }
  if (unanswerable !== undefined) return { kind: 'stuck', why: unanswerable }

  // The message ledger, not the session's queue: what waits for the turn to end is only there.
  // A `fyi` wakes nobody, so it may rest beside an idle overseer.
  const waiting = (await store.messages.listOpenBoundTo([row.id]))
    .filter((message) => message.urgency !== 'fyi')
    .map((message) => Date.parse(message.createdAt))
  if (waiting.length === 0) return undefined
  const oldest = Math.min(...waiting)
  const activity = await activityOf(store, row)
  const silent = { kind: 'stuck', why: 'messages wait for it and it does nothing' } as const
  // Told to go on: what waited then has reached it, or it works again.
  if (before?.kind === 'stuck') {
    const since = before.toldAt ?? before.at
    return oldest <= since && !(isAgentComputing(computing(row)) && activity > since)
      ? silent
      : undefined
  }
  return now - Math.max(oldest, activity) >= SILENT_AFTER_MS ? silent : undefined
}

const computing = (row: SessionRow) => ({
  status: row.status,
  archived: row.archived,
  lastActiveAt: row.lastActiveAt,
  agentState: row.agentState ?? undefined,
})

async function activityOf(store: SessionStore, row: SessionRow): Promise<number> {
  const saved = await store.savedReadings.sessionActivities([row.id as SessionId])
  return agentActivityAt(computing(row), saved.get(row.id)?.value.activityAt) ?? 0
}

/** A span and not a moment: the server does not know the reader's time zone. */
const spanWords = (ms: number): string => {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  if (minutes < 90) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`
}

async function judgePlan(
  { services, row, before, now }: Examined,
  stop: string,
): Promise<Diagnosis> {
  const known = before?.stop === stop ? before : undefined
  // It was told to go on after the reset, and this is still the stop from before.
  if (known?.kind === 'stuck') return { kind: 'stuck', why: known.why, stop }
  // Once the reset is past, the machine's reading no longer names it: the first answer is kept.
  const resetsAt =
    known?.until ?? Date.parse((await services.afterLimit.offer(row.id))?.resetsAt ?? '')
  const until = Number.isFinite(resetsAt) ? resetsAt : undefined
  if (now >= (until === undefined ? Date.parse(stop) + PLAN_UNKNOWN_MS : until + PLAN_GOES_ON_MS))
    return { kind: 'stuck', why: 'its plan has reset and it did not go on', stop }
  return {
    kind: 'plan',
    why:
      until === undefined
        ? 'its plan is used up'
        : `its plan is used up; it resets in about ${spanWords(until - now)}`,
    stop,
    ...(until === undefined ? {} : { until }),
  }
}
