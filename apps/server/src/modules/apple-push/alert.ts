/**
 * APPLE AS A ROUTE OF THE NOTIFICATION DELIVERY (POD-177): beside ntfy and email, called by the
 * same `NotificationDelivery`. Who is told, and when, is decided there and before; here a notice
 * becomes one alert on each of the member's phones.
 */
import { createHash, randomUUID } from 'node:crypto'
import { createLogger } from '@podium/logger'
import type { UserId } from '@podium/model'
import type { AttentionNotice } from '../../notify'
import type { SessionStore } from '../../store'
import { scheduleAlertRetry } from './alert-retry'
import { type ApnsAnswer, type ApnsClient, type ApnsPush, apnsClient } from './apns-client'
import { type ApplePush, openApplePush } from './config'
import { type Phone, phonesOf, serverIdOf } from './recipients'
import { MAX_ALERT_TEXT, shortLine } from './text'
import { ALERT_EXPIRY_MS } from './timing'

const log = createLogger('server:apple-push')

/** What a private phone shows instead of the notice. */
const PRIVATE_TITLE = 'Podium'
const PRIVATE_SESSION_BODY = 'An agent needs you'
const PRIVATE_NOTICE_BODY = 'You have a new notice'

/** One per event; a notice about nothing in particular is an event of its own. */
const collapseIdOf = ({ about }: AttentionNotice, serverId: string): string =>
  about
    ? createHash('sha256')
        .update(JSON.stringify([serverId, about.kind, about.id, about.event]))
        .digest('base64url')
    : randomUUID()

export function alertPush(
  phone: Pick<Phone, 'environment' | 'deviceToken' | 'bundleId' | 'private'>,
  notice: AttentionNotice,
  serverId: string,
  now: number,
  collapseId = collapseIdOf(notice, serverId),
): ApnsPush | undefined {
  if (phone.deviceToken === null) return undefined
  const { about } = notice
  const text = phone.private
    ? {
        title: PRIVATE_TITLE,
        body: about?.kind === 'session' ? PRIVATE_SESSION_BODY : PRIVATE_NOTICE_BODY,
      }
    : {
        title: shortLine(about?.title ?? notice.title, MAX_ALERT_TEXT),
        body: shortLine(notice.body, MAX_ALERT_TEXT),
      }
  return {
    environment: phone.environment,
    token: phone.deviceToken,
    topic: phone.bundleId,
    pushType: 'alert',
    priority: 10,
    expiresAt: now + ALERT_EXPIRY_MS,
    // A second try, or a job that runs again after a crash, replaces the alert on the phone.
    collapseId,
    payload: {
      aps: {
        alert: text,
        sound: 'default',
        ...(about ? { 'thread-id': `${about.kind}:${about.id}` } : {}),
      },
      podium: {
        serverId,
        ...(about?.kind === 'session' ? { sessionId: about.id } : {}),
        ...(about?.kind === 'notice' ? { noticeId: about.id } : {}),
      },
    },
  }
}

/** Forget a token Apple refused for good, unless the phone registered it again since. True when
 *  it is forgotten. */
export async function dropDeadToken(
  store: Pick<SessionStore, 'pushDevices'>,
  column: 'deviceToken' | 'startToken' | 'activityToken',
  token: string,
  answer: ApnsAnswer,
  sentAt: number,
): Promise<boolean> {
  if (answer.ok || answer.kind !== 'dead') return false
  return await store.pushDevices.dropToken(column, token, answer.deadAt ?? sentAt)
}

/** Send one alert, and forget its token when Apple calls it dead. */
export async function sendAlert(
  store: Pick<SessionStore, 'pushDevices'>,
  alert: ApnsPush,
  push: ApplePush,
  now: number,
  client: Pick<ApnsClient, 'send'>,
): Promise<ApnsAnswer> {
  const answer = await client.send(alert, push.credentials)
  if (!answer.ok) {
    await dropDeadToken(store, 'deviceToken', alert.token, answer, now)
    log.warn('Apple did not take an alert', { reason: answer.reason })
  }
  return answer
}

/** Send `notice` to every phone of `user`. Never throws: another route must still be tried. */
export async function sendAppleAlerts(
  store: SessionStore,
  user: UserId,
  notice: AttentionNotice,
  client: Pick<ApnsClient, 'send'> = apnsClient,
): Promise<void> {
  try {
    // The cheapest question first: most members of most servers have no phone here.
    if ((await store.pushDevices.ofMember(user)).length === 0) return
    const push = await openApplePush(store)
    if (!push) return
    const now = Date.now()
    const phones = await phonesOf(store, user, push.bundleId, now)
    const serverId = await serverIdOf(store)
    await Promise.all(
      phones.map(async (phone) => {
        const alert = alertPush(phone, notice, serverId, now)
        if (!alert) return
        const answer = await sendAlert(store, alert, push, now, client)
        // Only this phone, and only Apple: ntfy and email have their own.
        if (!answer.ok && answer.kind === 'later')
          await scheduleAlertRetry(store, {
            userId: user,
            signInId: phone.signInId,
            collapseId: alert.collapseId ?? '',
            notice: {
              ...notice,
              title: shortLine(notice.title, MAX_ALERT_TEXT),
              body: shortLine(notice.body, MAX_ALERT_TEXT),
            },
          })
      }),
    )
  } catch (err) {
    log.warn('could not send an Apple alert', { err })
  }
}
