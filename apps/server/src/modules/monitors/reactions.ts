/** The monitors' reactions (POD-155): the saved records that sources report, and what a session's own life does to its monitors. */
import { asSessionId } from '@podium/model'
import {
  issues,
  issueTestStates,
  offers,
  pendingInteractions,
  sessions,
} from '../../migrations/schema'
import type { SessionStore } from '../../store'
import { defineReaction, type ReactionRunContext } from '../reactions/define'
import { endMonitorsOf } from './delivery'
import type { MonitorOccurrence } from './occurrence'
import { monitorStarted } from './sources'
import { landedOf, openedOf, testsOf } from './sources/git'
import { offerOf, promptOf, startedOf } from './sources/session'

/** Raise what `read` finds in the saved record. Repeating it is safe: the occurrence's key is the same. */
async function raiseSaved(
  ctx: ReactionRunContext,
  read: (store: SessionStore, recordId: string) => Promise<MonitorOccurrence | undefined>,
): Promise<undefined> {
  const services = await ctx.services?.()
  if (!ctx.store || !services) throw new Error(`${ctx.kind} runs where a workspace's services are`)
  const occurrence = await read(ctx.store, ctx.recordId)
  return await ctx.commit(async () => {
    if (occurrence) await services.monitors.engine.raise([occurrence])
  }, 'done')
}

export const sessionStarted = defineReaction({
  id: 'monitors.session-started',
  description: 'Tell the monitors that watch a session start.',
  on: { kind: 'session', sources: [{ table: sessions, ops: ['i'] }] },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => await raiseSaved(ctx, startedOf),
})

export const promptOpened = defineReaction({
  id: 'monitors.prompt-opened',
  description: 'Tell the monitors that watch a session ask something.',
  on: { kind: 'pendingInteraction', sources: [{ table: pendingInteractions, ops: ['i'] }] },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => await raiseSaved(ctx, promptOf),
})

export const offerPosted = defineReaction({
  id: 'monitors.offer-posted',
  description: 'Tell the monitors that watch a session offer next steps.',
  on: {
    kind: 'session',
    sources: [{ table: offers, ops: ['i', 'u'], columns: [offers.createdAt] }],
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => await raiseSaved(ctx, offerOf),
})

export const issueLanded = defineReaction({
  id: 'monitors.issue-landed',
  description: 'Tell the monitors that watch a task land.',
  on: {
    kind: 'issueProjection',
    sources: [{ table: issues, ops: ['u'], columns: [issues.landedAt] }],
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => await raiseSaved(ctx, landedOf),
})

export const pullOpened = defineReaction({
  id: 'monitors.pull-opened',
  description: 'Tell the monitors that watch a task get its pull request.',
  on: {
    kind: 'issueProjection',
    sources: [{ table: issues, ops: ['u'], columns: [issues.prUrl] }],
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => await raiseSaved(ctx, openedOf),
})

export const issueTested = defineReaction({
  id: 'monitors.issue-tested',
  description: 'Tell the monitors that watch the tests of a task.',
  on: {
    kind: 'issueTestState',
    sources: [{ table: issueTestStates, ops: ['i', 'u'], columns: [issueTestStates.runJson] }],
  },
  key: 'record',
  maxItems: 1,
  run: async (ctx) => await raiseSaved(ctx, testsOf),
})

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
