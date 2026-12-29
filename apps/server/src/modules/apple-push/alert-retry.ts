/** The alert retry's name and payload, for the code that schedules it without its handler. */
import { z } from 'zod'
import type { SessionStore } from '../../store'
import type { JobKindRef } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { ALERT_RETRY_FIRST_MS } from './timing'

const AlertRetry = z.object({
  userId: z.string(),
  signInId: z.string(),
  collapseId: z.string(),
  notice: z.object({
    title: z.string(),
    body: z.string(),
    about: z
      .object({
        kind: z.enum(['session', 'notice']),
        id: z.string(),
        event: z.string(),
        title: z.string().optional(),
        stateSince: z.string().optional(),
      })
      .optional(),
  }),
})
export type AlertRetry = z.infer<typeof AlertRetry>

export const APPLE_ALERT_RETRY: JobKindRef<AlertRetry> = {
  kind: 'apple-push.alert-retry',
  lane: 'worker',
  payload: AlertRetry,
}

/** Try one alert again on one phone. A job of its own, so no other route sends twice. */
export async function scheduleAlertRetry(store: SessionStore, retry: AlertRetry): Promise<void> {
  await scheduleJob(store.database, APPLE_ALERT_RETRY, {
    workspaceId: store.workspaceId,
    key: `${retry.signInId} ${retry.collapseId}`,
    payload: retry,
    due: { delayMs: ALERT_RETRY_FIRST_MS },
  })
}
