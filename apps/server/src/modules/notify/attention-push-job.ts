import { asSessionId, asUserId, machinePathBasename, OVERSEER_ROLE } from '@podium/model'
import { overseerHoldsPushes } from '../away/oversight'
import { type JobKinds, jobKinds } from '../jobs/kinds'
import { ATTENTION_PUSH } from './attention-push'
import { NotificationDelivery, type NotificationPushers } from './delivery'
import { queueNoticeMail } from './mail-job'
import { agentNeed, claimTold, offerAlreadyTold } from './needs-you'
import { DEFAULT_NOTIFICATION_PUSHERS } from './service'

/** One session, no sockets or machine links. Network work is outside every transaction. */
export function defineAttentionPushJob(
  registry: JobKinds,
  pushers: NotificationPushers = DEFAULT_NOTIFICATION_PUSHERS,
) {
  return registry.define({
    ...ATTENTION_PUSH,
    maxItems: 1,
    holdMs: 60_000,
    retry: { limit: 2 },
    atLimit: 'drop',
    run: async (ctx) => {
      if (!ctx.store) throw new Error('an attention push requires a workspace')
      const store = ctx.store
      const sessionId = asSessionId(ctx.key)
      // Always re-read: the state that created this job may already have been undone.
      const session = await store.sessions.getSession(sessionId)
      const ownerUserId = asUserId(ctx.payload.ownerUserId)
      if (
        !session ||
        session.ownerUserId !== ownerUserId ||
        (session.status !== 'starting' && session.status !== 'live') ||
        !session.agentState ||
        !session.agentStateLive ||
        // The overseer's own turns are nothing to a person who is away (POD-163).
        session.role === OVERSEER_ROLE
      )
        return 'done'
      const name = session.name || session.title || machinePathBasename(session.cwd) || 'agent'
      // The app's own rule (POD-251): what a live coordinator answers, a snoozed agent and a
      // finished task send nothing. A later run of `notify.needs-you` tells it if that changes.
      const need = await agentNeed(store, sessionId, { name })
      if (need?.kind !== 'state' || need.snoozedUntil !== undefined || ctx.signal.aborted)
        return 'done'
      if (await offerAlreadyTold(store, need)) return 'done'
      // A repeated crash cannot produce an unbounded sequence of irreversible sends.
      if (ctx.attempt > 2) return 'done'
      // Its overseer hears of it instead (POD-163). It is not sent later.
      if (await overseerHoldsPushes(store, ownerUserId)) {
        await claimTold(store, sessionId, need.event)
        return 'done'
      }
      // Resolve the route before sending. Only the job's finish remains in the crash window.
      const settings = await store.settings.getSettingsFor(ownerUserId)
      const delivery = new NotificationDelivery(
        {
          getSettings: () => settings,
        },
        pushers,
      )
      await delivery.notifyExternal(
        need.notice,
        ownerUserId,
        async () =>
          ctx.signal.aborted ||
          (await ctx.database.memberWindowPresence.isVisible(store.workspaceId, ownerUserId)),
      )
      // Remembered, never asked here: every counted change of state sends.
      await claimTold(store, sessionId, need.event)
      if (ctx.mail && session.agentState.phase !== 'errored')
        return await queueNoticeMail(
          ctx,
          store,
          ownerUserId,
          'agent-attention',
          sessionId,
          need.event,
          settings.notifications,
        )
      return 'done'
    },
  })
}

export const attentionPushJob = defineAttentionPushJob(jobKinds)
