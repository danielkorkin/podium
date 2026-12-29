/**
 * THE SESSION FAMILY (POD-155). The end of a turn, an error, a wait and an exit are read from the
 * event log; a start, a prompt and an offer from the record that was saved, which the reactions in
 * `../reactions.ts` ask for here.
 */
import { asSessionId, parseInteractionRowId, type SessionId } from '@podium/model'
import { isAcceptedLiveTerminalEvent, type StewardEvent } from '../../../steward-events'
import type { SessionStore } from '../../../store'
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

/** The start of this session. */
export async function startedOf(
  store: SessionStore,
  recordId: string,
): Promise<MonitorOccurrence | undefined> {
  const session = await store.sessions.getSession(asSessionId(recordId))
  if (!session || session.deletedAt || session.agentKind === 'shell') return undefined
  if (Date.now() - Date.parse(session.createdAt) > NEW_FOR_MS) return undefined
  return {
    event: 'session.started',
    key: `started:${session.id}`,
    at: session.createdAt,
    sessionId: session.id,
    facts: {},
  }
}

/** What this session asks. */
export async function promptOf(
  store: SessionStore,
  recordId: string,
): Promise<MonitorOccurrence | undefined> {
  const ask = await store.interactions.get(parseInteractionRowId(recordId).interactionId)
  // Answered already: nobody needs to look. What it asks stays in the session.
  if (ask?.status !== 'asked') return undefined
  return {
    event: 'prompt.opened',
    key: `prompt:${ask.id}`,
    at: ask.askedAt,
    sessionId: ask.sessionId,
    facts: { kind: ask.kind },
  }
}

/** The next steps this session offers. */
export async function offerOf(
  store: SessionStore,
  recordId: string,
): Promise<MonitorOccurrence | undefined> {
  const sessionId = asSessionId(recordId)
  const offer = (await store.sessions.offersOf([sessionId]))[sessionId]
  if (!offer) return undefined
  return {
    event: 'offer.posted',
    key: `offer:${sessionId}:${offer.createdAt}`,
    at: offer.createdAt,
    sessionId,
    facts: { message: offer.message },
  }
}
