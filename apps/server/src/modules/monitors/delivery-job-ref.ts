import type { Subscription } from '../../store'
import { type JobKindRef, NO_PAYLOAD } from '../jobs/kinds'

/** Sends one subscriber's due notices; its key is {@link deliveryKey}. */
export const MONITOR_DELIVERY_JOB: JobKindRef<undefined> = {
  kind: 'monitors.deliver',
  lane: 'worker',
  payload: NO_PAYLOAD,
}

export const deliveryKey = (sub: Pick<Subscription, 'subscriberKind' | 'subscriberId'>): string =>
  `${sub.subscriberKind}:${sub.subscriberId}`

export function subscriberOfKey(
  key: string,
): Pick<Subscription, 'subscriberKind' | 'subscriberId'> {
  const at = key.indexOf(':')
  return {
    subscriberKind: key.slice(0, at) === 'issue' ? 'issue' : 'session',
    subscriberId: key.slice(at + 1),
  }
}
