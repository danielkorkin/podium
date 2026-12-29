/**
 * ONE LOOK AT ONE MEMBER'S LIVE ACTIVITIES (POD-177): read the summary, and send each phone what
 * `decideActivity` says. The job's key is the member. It runs after a change that can matter
 * (`reactions.ts`), after a registration, and at the time the last look asked for.
 *
 * A START IS CLAIMED BEFORE IT IS SENT, so a crash in between costs one missing card rather than a
 * second one. An update or an end is stored after it was sent: repeating one changes nothing.
 */
import { createLogger } from '@podium/logger'
import { asUserId } from '@podium/model'
import type { SessionStore } from '../../store'
import type { PushActivityState, PushTokenColumn } from '../../store/push-devices'
import { type JobKinds, type JobRunContext, jobKinds } from '../jobs/kinds'
import { activityPush, allWorkProps, decideActivity } from './activity'
import { APPLE_ACTIVITY_JOB } from './activity-job-kind'
import { dropDeadToken } from './alert'
import { type ApnsAnswer, type ApnsClient, apnsClient } from './apns-client'
import { type ApplePush, openApplePush } from './config'
import { type Phone, phonesOf, serverIdOf } from './recipients'
import { type WorkSummary, workSummaryOf } from './summary'
import { HOLD_AFTER_BUSY_MS, HOLD_AFTER_REFUSAL_MS, HOLD_AFTER_SERVER_ERROR_MS } from './timing'

const log = createLogger('server:apple-push')

export interface ActivityJobOptions {
  readonly client?: Pick<ApnsClient, 'send'>
  readonly now?: () => number
}

function holdAfter(answer: Extract<ApnsAnswer, { ok: false }>, now: number): number {
  if (answer.kind !== 'later') return now + HOLD_AFTER_REFUSAL_MS
  return now + ((answer.status ?? 0) >= 500 ? HOLD_AFTER_SERVER_ERROR_MS : HOLD_AFTER_BUSY_MS)
}

/** Returns when this phone wants the next look, or null. */
async function bringUpToDate(
  ctx: Pick<JobRunContext<undefined>, 'checkpoint' | 'signal'>,
  store: SessionStore,
  phone: Phone,
  push: ApplePush,
  summary: WorkSummary,
  serverId: string,
  client: Pick<ApnsClient, 'send'>,
  clock: () => number,
): Promise<number | null> {
  const now = clock()
  const props = allWorkProps(summary, { serverId, private: phone.private, now })
  const decision = decideActivity(phone, phone.startToken !== null, summary, props, now)
  const save = async (state: PushActivityState) =>
    await ctx.checkpoint(async () => await store.pushDevices.saveActivity(phone, state))

  const { send } = decision
  // The phone registered again since it was read: look again at what it says now.
  if (!(await save(decision.state))) return now
  if (!send || ctx.signal.aborted) return decision.wakeAt

  const column: PushTokenColumn = send.event === 'start' ? 'startToken' : 'activityToken'
  const token = phone[column]
  if (token === null) return decision.wakeAt
  const answer = await client.send(
    activityPush(phone, token, send.event, send.priority, props, now),
    push.credentials,
  )
  if (answer.ok) {
    // A start was stored with its claim.
    if (send.event !== 'start' && !(await save(send.sent))) return clock()
    return decision.wakeAt
  }

  log.warn('Apple did not take a Live Activity push', { event: send.event, reason: answer.reason })
  // Perhaps it arrived: keep the claim rather than show a second card.
  if (send.event === 'start' && answer.maybeSent) return decision.wakeAt
  // A dead token leaves the row. One the phone registered again after Apple's own date stays, and
  // waits like any other refusal.
  const dropped = await ctx.checkpoint(
    async () => await dropDeadToken(store, column, token, answer, now),
  )
  const holdUntil = dropped ? null : holdAfter(answer, now)
  await settleRefusal(ctx, store, phone, send.event === 'start' ? now : null, holdUntil)
  // A dead activity is over: the next look clears it, and may start one for a new reason.
  return dropped && send.event !== 'start' ? now : holdUntil
}

/** Store the pause Apple asked for, and give back a claimed start: the burst still has its
 *  activity to come. On the row as it is now, since the phone may have registered meanwhile. */
async function settleRefusal(
  ctx: Pick<JobRunContext<undefined>, 'checkpoint'>,
  store: SessionStore,
  phone: Phone,
  claimedAt: number | null,
  holdUntil: number | null,
): Promise<void> {
  await ctx.checkpoint(async () => {
    const row = await store.pushDevices.get(phone.signInId)
    if (!row) return
    const release =
      claimedAt !== null && row.startClaimedAt === claimedAt
        ? {
            startClaimedAt: null,
            burstUsed: false,
            sentHash: null,
            sentAttention: null,
            sentAt: null,
          }
        : {}
    await store.pushDevices.saveActivity(row, { ...row, ...release, holdUntil })
  })
}

export function defineAppleActivityJob(registry: JobKinds, options: ActivityJobOptions = {}) {
  const client = options.client ?? apnsClient
  const clock = options.now ?? Date.now
  return registry.define({
    ...APPLE_ACTIVITY_JOB,
    // Phones of one member; each costs at most one request to Apple.
    maxItems: 20,
    // The next change schedules it again.
    atLimit: 'drop',
    // Longer than every request's own limit, one after another for the usual few phones.
    held: true,
    run: async (ctx) => {
      const { store } = ctx
      if (!store) throw new Error('a Live Activity requires a workspace')
      const userId = asUserId(ctx.key)
      const push = await openApplePush(store)
      if (!push) return 'done'
      const phones = (await phonesOf(store, userId, push.bundleId, clock())).filter(
        (phone) => phone.startToken !== null || phone.activityId !== null,
      )
      if (phones.length === 0) return 'done'
      const summary = await workSummaryOf(store, userId, clock())
      const serverId = await serverIdOf(store)
      const wakes: number[] = []
      for (const phone of phones.slice(0, ctx.maxItems)) {
        if (ctx.signal.aborted) break
        const at = await bringUpToDate(ctx, store, phone, push, summary, serverId, client, clock)
        if (at !== null) wakes.push(at)
      }
      return wakes.length === 0
        ? 'done'
        : { again: { delayMs: Math.max(1_000, Math.min(...wakes) - clock()) } }
    },
  })
}

export const appleActivityJob = defineAppleActivityJob(jobKinds)
