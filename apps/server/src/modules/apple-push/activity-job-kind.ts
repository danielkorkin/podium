/** The Live Activity job's name, for the code that schedules it without its handler (POD-177). */
import type { UserId } from '@podium/model'
import type { SessionStore } from '../../store'
import { type JobKindRef, NO_PAYLOAD } from '../jobs/kinds'
import { type JobDue, scheduleJob } from '../jobs/schedule'

export const APPLE_ACTIVITY_JOB = {
  kind: 'apple-push.activity',
  lane: 'worker',
  payload: NO_PAYLOAD,
} as const satisfies JobKindRef<undefined>

/** Look at one member's summary, and bring their phones up to date. */
export async function scheduleActivityLook(
  store: SessionStore,
  userId: UserId,
  due?: JobDue,
): Promise<void> {
  await scheduleJob(store.database, APPLE_ACTIVITY_JOB, {
    workspaceId: store.workspaceId,
    key: userId,
    payload: undefined,
    ...(due ? { due } : {}),
  })
}
