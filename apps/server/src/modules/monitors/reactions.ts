/** The monitors' reactions (POD-155): the sources' own, and the end of a deleted session's monitors. */
import { asSessionId } from '@podium/model'
import { sessions } from '../../migrations/schema'
import { defineReaction } from '../reactions/define'
import './sources'

export const monitorsEndWithSession = defineReaction({
  id: 'monitors.end-with-session',
  description: 'Remove the monitors of a session that was deleted.',
  on: {
    kind: 'session',
    sources: [{ table: sessions, ops: ['u', 'd'], columns: [sessions.deletedAt] }],
  },
  when: (change) => change.op === 'remove',
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const services = await ctx.services?.()
    if (!ctx.store || !services)
      throw new Error(`${ctx.kind} runs where a workspace's services are`)
    const { store } = ctx
    const subscriberId = asSessionId(ctx.recordId)
    return await ctx.commit(async () => {
      const session = await store.sessions.getSession(subscriberId)
      if (session && !session.deletedAt) return
      for (const monitor of await store.events.listSubscriptions({ subscriberId }))
        await services.monitors.delivery.removeMonitor(monitor.id)
    }, 'done')
  },
})
