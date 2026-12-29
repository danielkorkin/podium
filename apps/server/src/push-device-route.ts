/**
 * A PHONE'S PUSH REGISTRATION (POD-177): `POST /auth/push-device` stores the tokens under the
 * caller's own sign-in, `DELETE` forgets them. The sign-in is the key, so a phone can only ever
 * register itself, for the member it is signed in as.
 */
import { createLogger } from '@podium/logger'
import { asUserId, type PushDeviceRefusal, RegisterPushDeviceRequest } from '@podium/model'
import type { Context, Hono } from 'hono'
import { type MemberOfRequest, refusalAnswer } from './identity/member-of-request'
import { scheduleActivityLook } from './modules/apple-push/activity-job-kind'
import { applePushStatus } from './modules/apple-push/config'
import { isForeignOrigin, type OriginPolicy, OWN_ORIGIN_ONLY } from './request-origin'
import type { SessionStore } from './store'
import { NEW_ACTIVITY_STATE, type PushActivityState } from './store/push-devices'

const log = createLogger('server:apple-push')

export interface PushDeviceRouteDeps {
  readonly store: SessionStore
  readonly memberOfRequest: MemberOfRequest
  readonly originPolicy?: OriginPolicy
}

/** The activity state after the phone said which activity it shows. */
function withReported(
  state: PushActivityState,
  activity: RegisterPushDeviceRequest['activity'],
  now: number,
): PushActivityState {
  if (activity === undefined) return state
  const over = {
    ...state,
    activityId: null,
    activityToken: null,
    activityStartedAt: null,
    startClaimedAt: null,
    sentHash: null,
    sentAttention: null,
    sentAt: null,
  }
  // None is shown. This burst keeps the one it had: closing the card does not bring it back.
  if (activity === null) return over
  if (activity.id === state.activityId) return { ...state, activityToken: activity.token }
  const startedAt = activity.startedAt ? Date.parse(activity.startedAt) : now
  return {
    // The one the server started shows what was sent with the start; any other shows something else.
    ...(state.startClaimedAt === null ? over : state),
    activityId: activity.id,
    activityToken: activity.token,
    activityStartedAt: Math.min(startedAt, now),
    startClaimedAt: null,
    burstUsed: true,
  }
}

/** A sign-in ended: its phone gets nothing more. Every send checks the sign-in too, so a failure
 *  here must not fail the sign-out. */
export async function forgetPushDevice(
  store: Pick<SessionStore, 'pushDevices'>,
  signInId: string,
): Promise<void> {
  try {
    await store.pushDevices.removeSignIn(signInId)
  } catch (err) {
    log.warn('could not delete the push registration of an ended sign-in', { err })
  }
}

export function registerPushDeviceRoute(
  app: Hono,
  deps: (request: Request) => PushDeviceRouteDeps,
): void {
  const caller = async (c: Context, { memberOfRequest, originPolicy }: PushDeviceRouteDeps) => {
    c.header('cache-control', 'no-store')
    if (isForeignOrigin(originPolicy ?? OWN_ORIGIN_ONLY, c.req.raw))
      return c.json({ error: 'Origin refused' }, 403)
    const member = await memberOfRequest(c.req.raw)
    if (member.kind !== 'member') {
      const refusal = refusalAnswer(member)
      return c.json(refusal.body, refusal.status)
    }
    if (!member.deviceSignIn) return c.json({ error: 'authentication required' }, 401)
    return { userId: asUserId(member.memberId), signInId: member.deviceSignIn.id }
  }

  app.post('/auth/push-device', async (c) => {
    const opts = deps(c.req.raw)
    const { store } = opts
    const who = await caller(c, opts)
    if (who instanceof Response) return who
    const input = RegisterPushDeviceRequest.safeParse(await c.req.json().catch(() => undefined))
    if (!input.success) return c.json({ error: 'invalid registration' }, 400)
    const body = input.data
    const refuse = (error: PushDeviceRefusal) => c.json({ error }, 409)
    const status = await applePushStatus(store)
    if (!status.configured) return refuse('not-configured')
    if (status.bundleId !== body.bundleId) return refuse('wrong-bundle')

    await store.pushDevices.createOrJoinTransaction(async () => {
      const row = await store.pushDevices.get(who.signInId)
      // Tokens of another build of the app, or of another member, are not carried on.
      const before =
        row?.userId === who.userId &&
        row.bundleId === body.bundleId &&
        row.environment === body.environment
          ? row
          : undefined
      const now = Date.now()
      const deviceToken =
        body.deviceToken === undefined ? (before?.deviceToken ?? null) : body.deviceToken
      const startToken =
        body.startToken === undefined ? (before?.startToken ?? null) : body.startToken
      await store.pushDevices.save(
        {
          signInId: who.signInId,
          userId: who.userId,
          bundleId: body.bundleId,
          environment: body.environment,
          // The person's choice, so it outlives a change of build: only another member's is dropped.
          private: body.private ?? (row?.userId === who.userId && row.private),
          deviceToken,
          startToken,
          // Always later than the last one, so a sender can tell that the row changed.
          registeredAt: Math.max(now, (row?.registeredAt ?? 0) + 1),
        },
        withReported(before ?? NEW_ACTIVITY_STATE, body.activity, now),
      )
      if (startToken !== null || body.activity) await scheduleActivityLook(store, who.userId)
    })
    return c.json({ ok: true })
  })

  app.delete('/auth/push-device', async (c) => {
    const opts = deps(c.req.raw)
    const who = await caller(c, opts)
    if (who instanceof Response) return who
    await opts.store.pushDevices.removeSignIn(who.signInId)
    return c.json({ ok: true })
  })
}
