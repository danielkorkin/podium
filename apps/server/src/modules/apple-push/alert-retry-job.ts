/**
 * AN ALERT APPLE DID NOT TAKE FOR A PASSING REASON (POD-177), tried again on that one phone: its
 * network or Apple's was away, or Apple was busy. Each failure is a failure of the job, whose limit
 * and pauses bound the tries, a crash included. The alert's own id makes a repeat harmless.
 *
 * Everything is read anew: the phone may have signed out or turned private, and the alert is
 * dropped when it tells of something that is over.
 */
import { asSessionId, asUserId, type UserId } from '@podium/model'
import type { SessionStore } from '../../store'
import { type JobKinds, jobKinds } from '../jobs/kinds'
import { alertPush, sendAlert } from './alert'
import { type AlertRetry, APPLE_ALERT_RETRY } from './alert-retry'
import { type ApnsClient, apnsClient } from './apns-client'
import { openApplePush } from './config'
import { phonesOf, serverIdOf } from './recipients'
import { ALERT_RETRIES, ALERT_RETRY_PAUSE_MS } from './timing'

async function stillCurrent(
  store: SessionStore,
  userId: UserId,
  about: AlertRetry['notice']['about'],
): Promise<boolean> {
  if (!about) return true
  if (about.kind === 'notice') {
    const [notice] = await store.notices.openByIds([about.id])
    return notice?.recipientUserId === userId
  }
  const session = await store.sessions.getSession(asSessionId(about.id))
  if (session?.ownerUserId !== userId) return false
  if (about.stateSince !== undefined && session.agentState?.since !== about.stateSince) return false
  // Someone who has Podium open has seen it, as at the first send.
  return !(await store.database.memberWindowPresence.isVisible(store.workspaceId, userId))
}

export function defineAlertRetryJob(
  registry: JobKinds,
  client: Pick<ApnsClient, 'send'> = apnsClient,
) {
  return registry.define({
    ...APPLE_ALERT_RETRY,
    maxItems: 1,
    retry: { limit: ALERT_RETRIES, baseMs: ALERT_RETRY_PAUSE_MS },
    atLimit: 'drop',
    run: async ({ store, payload }) => {
      if (!store) throw new Error('an alert requires a workspace')
      const userId = asUserId(payload.userId)
      const push = await openApplePush(store)
      if (!push) return 'done'
      const now = Date.now()
      const phones = await phonesOf(store, userId, push.bundleId, now)
      const phone = phones.find((one) => one.signInId === payload.signInId)
      if (!phone || !(await stillCurrent(store, userId, payload.notice.about))) return 'done'
      const alert = alertPush(
        phone,
        payload.notice,
        await serverIdOf(store),
        now,
        payload.collapseId,
      )
      if (!alert) return 'done'
      const answer = await sendAlert(store, alert, push, now, client)
      if (!answer.ok && answer.kind === 'later')
        throw new Error(`Apple did not take the alert: ${answer.reason}`)
      return 'done'
    },
  })
}

export const appleAlertRetryJob = defineAlertRetryJob(jobKinds)
