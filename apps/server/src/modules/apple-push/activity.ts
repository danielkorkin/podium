/**
 * WHAT TO SEND TO ONE PHONE'S LIVE ACTIVITY, AND WHEN (POD-177). Pure: the job
 * (`activity-job.ts`) reads the rows, sends, and stores the state this returns.
 *
 * ONE BURST OF WORK HAS ONE ACTIVITY. It starts when something works or waits. It ends after ten
 * minutes in which nothing works AND nothing waits, so one that waits for the person stays. When
 * it ends another way (Apple's 8 hours, or the person closed it), the next one needs a reason: a
 * new burst (after ten quiet minutes) or a new wait. The same unchanged work never starts a second
 * one, so there is no loop.
 */
import { createHash } from 'node:crypto'
import { ALL_WORK_VERSION, ALL_WORK_WIDGET, type AllWorkProps } from '@podium/model'
import type { PushActivityState } from '../../store/push-devices'
import type { ApnsPush } from './apns-client'
import type { Phone } from './recipients'
import type { WorkSummary } from './summary'
import {
  ACTIVITY_ATTENTION_GAP_MS,
  ACTIVITY_MAX_MS,
  ACTIVITY_QUIET_MS,
  ACTIVITY_RENEW_MS,
  ACTIVITY_ROUTINE_GAP_MS,
  ACTIVITY_STALE_MS,
  ACTIVITY_START_EXPIRY_MS,
} from './timing'

export type ActivityEvent = 'start' | 'update' | 'end'

export interface ActivityDecision {
  /** The state before anything is sent. A start is claimed in it. */
  readonly state: PushActivityState
  readonly send?: {
    readonly event: ActivityEvent
    readonly priority: 5 | 10
    /** The state once Apple took it. */
    readonly sent: PushActivityState
  }
  /** When to look again if nothing changes before; null: only a change matters. */
  readonly wakeAt: number | null
}

/** The card's content. A private phone gets counts and kinds, no name of anything. */
export function allWorkProps(
  summary: WorkSummary,
  options: { readonly serverId: string; readonly private: boolean; readonly now: number },
): AllWorkProps {
  const { needs, top } = summary
  const hide = options.private
  return {
    v: ALL_WORK_VERSION,
    serverId: options.serverId,
    working: summary.working,
    waiting: summary.waiting,
    needs: needs && {
      ...needs,
      title: hide ? null : needs.title,
      // An empty line says nothing.
      text: hide ? null : needs.text || null,
    },
    top: top && { ...top, ref: hide ? null : top.ref, title: hide ? null : top.title },
    updatedAt: new Date(options.now).toISOString(),
  }
}

const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('base64url')

const hashOf = ({ updatedAt: _time, ...content }: AllWorkProps): string => digest(content)
/** The part worth an immediate update: what asks for the person. */
const attentionOf = (props: AllWorkProps): string =>
  digest([
    props.waiting,
    props.needs?.sessionId ?? null,
    props.needs?.issueId ?? null,
    props.needs?.kind ?? null,
    // The same agent with its next question.
    props.needs?.since ?? null,
  ])

const NO_ACTIVITY = {
  activityId: null,
  activityToken: null,
  activityStartedAt: null,
  sentHash: null,
  sentAttention: null,
  sentAt: null,
} as const

const earliest = (...times: (number | null | undefined)[]): number | null => {
  const known = times.filter((time): time is number => typeof time === 'number')
  return known.length ? Math.min(...known) : null
}

export function decideActivity(
  before: PushActivityState,
  hasStartToken: boolean,
  summary: WorkSummary,
  props: AllWorkProps,
  now: number,
): ActivityDecision {
  let state: PushActivityState = { ...before }
  const busy = summary.working > 0 || summary.waiting > 0

  // The activity is over: Apple's 8 hours, or a token Apple refused (`dropDeadToken`).
  if (
    state.activityId !== null &&
    (state.activityToken === null || now - (state.activityStartedAt ?? now) >= ACTIVITY_MAX_MS)
  )
    state = { ...state, ...NO_ACTIVITY, burstUsed: true }
  // A start the phone never reported back: by now Apple has ended it.
  if (state.startClaimedAt !== null && now - state.startClaimedAt >= ACTIVITY_MAX_MS)
    state = { ...state, startClaimedAt: null }

  const quietFor = state.quietSince === null ? 0 : now - state.quietSince
  if (busy) {
    if (quietFor >= ACTIVITY_QUIET_MS) state = { ...state, burstUsed: false }
    state = { ...state, quietSince: null }
  } else if (state.quietSince === null) state = { ...state, quietSince: now }

  const newWait = summary.newestWaitAt > state.waitingSeenAt || summary.waiting > state.waitingSeen
  state = {
    ...state,
    ...(newWait ? { burstUsed: false } : {}),
    waitingSeenAt: Math.max(state.waitingSeenAt, summary.newestWaitAt),
    waitingSeen: summary.waiting,
    holdUntil: state.holdUntil !== null && state.holdUntil > now ? state.holdUntil : null,
  }

  const sent = {
    ...state,
    sentHash: hashOf(props),
    sentAttention: attentionOf(props),
    sentAt: now,
  }
  // A silent agent stops counting as working, and a machine goes away, without a write here.
  const lookAgain = summary.working > 0 ? now + ACTIVITY_RENEW_MS : null

  if (state.activityToken === null) {
    const mayStart = busy && hasStartToken && state.startClaimedAt === null && !state.burstUsed
    if (!mayStart) return { state, wakeAt: earliest(lookAgain, summary.nextSnoozeEnd) }
    if (state.holdUntil !== null) return { state, wakeAt: state.holdUntil }
    // Claimed before it is sent: after a crash in between, a second start would show two cards.
    const claimed = { ...sent, startClaimedAt: now, burstUsed: true }
    return {
      state: claimed,
      send: { event: 'start', priority: 10, sent: claimed },
      wakeAt: earliest(lookAgain, summary.nextSnoozeEnd),
    }
  }

  const limit = (state.activityStartedAt ?? now) + ACTIVITY_MAX_MS
  const quietEnd = state.quietSince === null ? null : state.quietSince + ACTIVITY_QUIET_MS
  if (quietEnd !== null && quietEnd <= now) {
    if (state.holdUntil !== null) return { state, wakeAt: earliest(state.holdUntil, limit) }
    return {
      state,
      send: { event: 'end', priority: 10, sent: { ...state, ...NO_ACTIVITY } },
      wakeAt: summary.nextSnoozeEnd,
    }
  }

  const attention = sent.sentAttention !== state.sentAttention
  const changed = sent.sentHash !== state.sentHash
  const sentAt = state.sentAt ?? Number.NEGATIVE_INFINITY
  const dueAt = attention
    ? sentAt + ACTIVITY_ATTENTION_GAP_MS
    : changed
      ? sentAt + ACTIVITY_ROUTINE_GAP_MS
      : busy
        ? sentAt + ACTIVITY_RENEW_MS
        : null
  const next = (update: number | null) =>
    earliest(update, limit, quietEnd, summary.nextSnoozeEnd, lookAgain)
  if (dueAt === null || Math.max(dueAt, state.holdUntil ?? 0) > now)
    return { state, wakeAt: next(dueAt === null ? null : Math.max(dueAt, state.holdUntil ?? 0)) }
  return {
    state,
    send: { event: 'update', priority: attention ? 10 : 5, sent },
    wakeAt: next(busy ? now + ACTIVITY_RENEW_MS : null),
  }
}

/** The text of a start, which Apple requires. Counts only, so it is the same on a private phone. */
function startText({ working, waiting }: AllWorkProps): string {
  if (waiting > 0) return waiting === 1 ? '1 agent needs you' : `${waiting} agents need you`
  return working === 1 ? '1 agent is working' : `${working} agents are working`
}

export function activityPush(
  phone: Pick<Phone, 'environment' | 'bundleId'>,
  token: string,
  event: ActivityEvent,
  priority: 5 | 10,
  props: AllWorkProps,
  now: number,
): ApnsPush {
  const seconds = (at: number) => Math.floor(at / 1_000)
  return {
    environment: phone.environment,
    token,
    topic: `${phone.bundleId}.push-type.liveactivity`,
    pushType: 'liveactivity',
    priority,
    // A newer update replaces one that did not arrive.
    expiresAt: now + (event === 'start' ? ACTIVITY_START_EXPIRY_MS : ACTIVITY_STALE_MS),
    payload: {
      aps: {
        timestamp: seconds(now),
        event,
        // The shape expo-widgets reads: the widget's name and its props as JSON text.
        'content-state': { name: ALL_WORK_WIDGET, props: JSON.stringify(props) },
        ...(event === 'end'
          ? { 'dismissal-date': seconds(now) }
          : { 'stale-date': seconds(now + ACTIVITY_STALE_MS) }),
        ...(event === 'start'
          ? {
              'attributes-type': 'LiveActivityAttributes',
              attributes: {},
              'input-push-token': 1,
              alert: { title: 'Podium', body: startText(props) },
            }
          : {}),
      },
    },
  }
}
