/** The monitors' reactions (POD-155): the sources' own, and what a session's own life does to its monitors. */
import { asSessionId } from '@podium/model'
import { sessions } from '../../migrations/schema'
import { defineReaction } from '../reactions/define'
import { endMonitorsOf } from './delivery'
import { monitorStarted } from './sources'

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
      await endMonitorsOf(services.monitors.delivery, subscriberId)
    }, 'done')
  },
})

/** The due jobs of an exited session's monitors stop by themselves; a session that runs again needs them back. */
export const monitorsStartWithSession = defineReaction({
  id: 'monitors.start-with-session',
  description: 'Start the timers of a session’s monitors again when it runs again.',
  on: {
    kind: 'session',
    sources: [{ table: sessions, ops: ['u'], columns: [sessions.status] }],
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => {
    const services = await ctx.services?.()
    if (!ctx.store || !services)
      throw new Error(`${ctx.kind} runs where a workspace's services are`)
    const { store } = ctx
    return await ctx.commit(async () => {
      for (const { id } of await store.events.listSubscriptions({ subscriberId: ctx.recordId })) {
        const monitor = await services.monitors.engine.active(id)
        if (monitor) await monitorStarted(store, monitor)
      }
    }, 'done')
  },
})
