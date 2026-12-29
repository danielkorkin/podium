/**
 * APPLE AS A ROUTE OF THE NOTIFICATION DELIVERY (POD-177): beside ntfy and email, called by the
 * same `NotificationDelivery`. Who is told, and when, is decided there and before; here a notice
 * becomes one alert on each of the member's phones.
 */
import { createHash } from 'node:crypto'
import { createLogger } from '@podium/logger'
import type { UserId } from '@podium/model'
import type { AttentionNotice } from '../../notify'
import type { SessionStore } from '../../store'
import { type ApnsAnswer, type ApnsClient, type ApnsPush, apnsClient } from './apns-client'
import { openApplePush } from './config'
import { type Phone, phonesOf, serverIdOf } from './recipients'
import { MAX_ALERT_TEXT, shortLine } from './text'
import { ALERT_EXPIRY_MS } from './timing'

const log = createLogger('server:apple-push')

/** What a private phone shows instead of the notice. */
const PRIVATE_TITLE = 'Podium'
const PRIVATE_SESSION_BODY = 'An agent needs you'
const PRIVATE_NOTICE_BODY = 'You have a new notice'

export function alertPush(
  phone: Pick<Phone, 'environment' | 'deviceToken' | 'bundleId' | 'private'>,
  notice: AttentionNotice,
  serverId: string,
  now: number,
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
    // A job that runs again after a crash replaces its alert instead of repeating it.
    ...(about
      ? {
          collapseId: createHash('sha256')
            .update(JSON.stringify([serverId, about.kind, about.id, about.event]))
            .digest('base64url'),
        }
      : {}),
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
        const answer = await client.send(alert, push.credentials)
        if (answer.ok) return
        await dropDeadToken(store, 'deviceToken', alert.token, answer, now)
        log.warn('Apple did not take an alert', { reason: answer.reason })
      }),
    )
  } catch (err) {
    log.warn('could not send an Apple alert', { err })
  }
}
