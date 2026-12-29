/**
 * THE SESSION FAMILY (POD-155). The end of a turn, an error, a wait and an exit are read from the
 * event log; a start, a prompt and an offer from the record that was saved.
 */
import { asSessionId, parseInteractionRowId, type SessionId } from '@podium/model'
import { offers, pendingInteractions, sessions } from '../../../migrations/schema'
import { isAcceptedLiveTerminalEvent, type StewardEvent } from '../../../steward-events'
import type { SessionStore } from '../../../store'
import { defineReaction, type ReactionRunContext } from '../../reactions/define'
import type { MonitorOccurrence, MonitorSource } from '../occurrence'

/** A session saved long after it was made was copied in (an import), not started. */
const NEW_FOR_MS = 10 * 60_000

function eventOf(e: StewardEvent): string | undefined {
  if (e.kind === 'session.exited') return 'session.exited'
  if (e.kind !== 'session.phase') return undefined
  const p = e.payload as { phase?: string; verdict?: string } | null
  if ((p?.phase === 'idle' || p?.phase === 'errored') && !isAcceptedLiveTerminalEvent(e))
    return undefined
  if (p?.phase === 'idle' && p.verdict === 'done') return 'session.finished'
  if (p?.phase === 'errored') return 'session.errored'
  return p?.phase === 'needs_user' ? 'session.waiting' : undefined
}

export const sessionSource: MonitorSource = {
  family: 'session',
  fromLog: (e) => {
    const event = eventOf(e)
    if (event === undefined) return []
    const p = e.payload as { code?: number | null; causedBySessionId?: SessionId } | null
    return [
      {
        event,
        key: `event:${e.id}`,
        at: e.ts,
        sessionId: asSessionId(e.subject),
        facts: { ...(p?.code != null ? { code: String(p.code) } : {}) },
        ...(p?.causedBySessionId ? { causedBySessionId: p.causedBySessionId } : {}),
      },
    ]
  },
}

/** Raise what `read` finds. Repeating it is safe: the occurrence's key is the same. */
async function raiseSaved(
  ctx: ReactionRunContext,
  read: (store: SessionStore) => Promise<MonitorOccurrence | undefined>,
): Promise<undefined> {
  const services = await ctx.services?.()
  if (!ctx.store || !services) throw new Error(`${ctx.kind} runs where a workspace's services are`)
  const occurrence = await read(ctx.store)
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
  run: async (ctx) =>
    await raiseSaved(ctx, async (store) => {
      const session = await store.sessions.getSession(asSessionId(ctx.recordId))
      if (!session || session.deletedAt || session.agentKind === 'shell') return undefined
      if (Date.now() - Date.parse(session.createdAt) > NEW_FOR_MS) return undefined
      return {
        event: 'session.started',
        key: `started:${session.id}`,
        at: session.createdAt,
        sessionId: session.id,
        facts: {},
      }
    }),
})

export const promptOpened = defineReaction({
  id: 'monitors.prompt-opened',
  description: 'Tell the monitors that watch a session ask something.',
  on: { kind: 'pendingInteraction', sources: [{ table: pendingInteractions, ops: ['i'] }] },
  key: 'record',
  maxItems: 1,
  run: async (ctx) =>
    await raiseSaved(ctx, async (store) => {
      const ask = await store.interactions.get(parseInteractionRowId(ctx.recordId).interactionId)
      // Answered already: nobody needs to look. What it asks stays in the session.
      if (ask?.status !== 'asked') return undefined
      return {
        event: 'prompt.opened',
        key: `prompt:${ask.id}`,
        at: ask.askedAt,
        sessionId: ask.sessionId,
        facts: { kind: ask.kind },
      }
    }),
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
  run: async (ctx) =>
    await raiseSaved(ctx, async (store) => {
      const sessionId = asSessionId(ctx.recordId)
      const offer = (await store.sessions.offersOf([sessionId]))[sessionId]
      if (!offer) return undefined
      return {
        event: 'offer.posted',
        key: `offer:${sessionId}:${offer.createdAt}`,
        at: offer.createdAt,
        sessionId,
        facts: { message: offer.message },
      }
    }),
})
