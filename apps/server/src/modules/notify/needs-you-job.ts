/**
 * AN ALERT FOR A NEED NO CHANGE OF AGENT STATE ANNOUNCES (POD-251): an offer, a review or a
 * decision with no agent asking, the end of a timed snooze, and a question whose coordinator
 * ended. `reactions.ts` schedules it; an agent's own state is `notify.attention-push`'s.
 *
 * The run reads the need as it is now, remembers it (one alert per need), then tells the person's
 * browsers, ntfy and e-mail.
 */
import { asUserId } from '@podium/model'
import { z } from 'zod'
import { overseerHoldsPushes } from '../away/oversight'
import { type JobKindRef, type JobKinds, type JobOutcome, jobKinds } from '../jobs/kinds'
import { NotificationDelivery, type NotificationPushers } from './delivery'
import { queueNoticeMail } from './mail-job'
import { claimTold, needOf } from './needs-you'
import { DEFAULT_NOTIFICATION_PUSHERS } from './service'

export const NeedsYouPayload = z
  .object({
    source: z.string(),
    /** `new`: an offer or a task began to ask. */
    cause: z.enum(['new', 'snooze', 'coordinator']),
    /** `snooze`: when it ends, epoch ms; 0 once it was lifted. */
    until: z.number().optional(),
  })
  .strict()
export type NeedsYouPayload = z.infer<typeof NeedsYouPayload>

export const NEEDS_YOU: JobKindRef<NeedsYouPayload> = {
  kind: 'notify.needs-you',
  lane: 'worker',
  payload: NeedsYouPayload,
}
export const needsYouKey = ({ cause, source }: NeedsYouPayload): string => `${cause}:${source}`

export function defineNeedsYouJob(
  registry: JobKinds,
  pushers: NotificationPushers = DEFAULT_NOTIFICATION_PUSHERS,
) {
  return registry.define({
    ...NEEDS_YOU,
    maxItems: 1,
    holdMs: 60_000,
    retry: { limit: 2 },
    atLimit: 'drop',
    run: async (ctx): Promise<JobOutcome | undefined> => {
      const { store } = ctx
      if (!store) throw new Error('an alert requires a workspace')
      if (ctx.attempt > 2 || ctx.signal.aborted) return 'done'
      const { source, cause, until } = ctx.payload
      const now = Date.now()
      if (cause === 'snooze') {
        if (!until) return 'done'
        if (until > now) return { again: { at: until } }
      }
      const need = await needOf(store, source, { now })
      if (!need || need.snoozedUntil !== undefined) return 'done'
      // A new question of the agent's own state has its own push.
      if (cause === 'new' && need.kind === 'state') return 'done'
      const event = cause === 'snooze' ? `${need.event}:snooze:${until}` : need.event
      // Remembered before the send: a crash loses one alert, and never repeats one.
      if (!(await ctx.checkpoint(async () => await claimTold(store, source, event, now))))
        return 'done'
      const owner = asUserId(need.ownerUserId)
      ctx.database.wakeUps.publishAttention(store.workspaceId, [`${source} ${need.event}`])
      // Its overseer hears of it instead (POD-163). It is remembered, so it is not sent later.
      if (await overseerHoldsPushes(store, owner)) return 'done'
      const settings = await store.settings.getSettingsFor(owner)
      const delivery = new NotificationDelivery({ getSettings: () => settings }, pushers)
      await delivery.notifyExternal(
        need.notice,
        owner,
        async () =>
          ctx.signal.aborted ||
          (await ctx.database.memberWindowPresence.isVisible(store.workspaceId, owner)),
      )
      if (ctx.mail && !need.event.startsWith('errored:'))
        return await queueNoticeMail(
          ctx,
          store,
          owner,
          'agent-attention',
          source,
          need.event,
          settings.notifications,
        )
      return 'done'
    },
  })
}

export const needsYouJob = defineNeedsYouJob(jobKinds)
