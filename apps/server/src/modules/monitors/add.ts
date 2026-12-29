/** WHAT A CALLER ASKED TO WATCH, CHECKED (POD-155): for `issues.subscriptionAdd`, both CLIs. */
import {
  asIssueId,
  asSessionId,
  type MonitorFilterValues,
  monitorLine,
  monitorProblem,
  type SessionId,
} from '@podium/model'
import type { Subscription } from '../../store'
import { watchRefusal } from './rights'
import { placesOf, type SubscriberReads } from './subscriber'

export interface MonitorRequest {
  readonly event: string
  readonly source: { readonly kind: Subscription['sourceKind']; readonly ref: string }
  readonly filter?: MonitorFilterValues | undefined
  readonly expiresAt?: string | undefined
  readonly note?: string | undefined
}

export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: 'BAD_REQUEST' | 'FORBIDDEN'; readonly message: string }

const bad = (message: string) => ({ ok: false, code: 'BAD_REQUEST', message }) as const
const forbidden = (message: string) => ({ ok: false, code: 'FORBIDDEN', message }) as const

const RELATIONSHIPS = ['my-children', 'my-subtree']

/** The event, its filter, the end time and the note, as they are stored. */
export function checkMonitor(
  request: MonitorRequest,
  now: number,
): Checked<{ readonly expiresAt?: string; readonly note?: string }> {
  const problem = monitorProblem({
    event: request.event,
    sourceKind: request.source.kind,
    filter: request.filter,
  })
  if (problem) return bad(problem)
  const { kind, ref } = request.source
  if ((kind === 'issue' || kind === 'session') && !ref) return bad(`name the ${kind} to watch`)
  if (kind === 'relationship' && !RELATIONSHIPS.includes(ref))
    return bad(`a relationship is one of: ${RELATIONSHIPS.join(', ')}`)
  const until = request.expiresAt === undefined ? undefined : Date.parse(request.expiresAt)
  if (until !== undefined && !(until > now))
    return bad('the end time must be a date and time in the future')
  const note = monitorLine(request.note ?? '', 500)
  return {
    ok: true,
    value: {
      ...(until === undefined ? {} : { expiresAt: new Date(until).toISOString() }),
      ...(note ? { note } : {}),
    },
  }
}

/**
 * The stored ref of a source that is about the subscriber's own person or place. An omitted ref is
 * the one the subscriber uses. `issue`, `session` and relationships are checked by the caller.
 */
export async function ownSourceRef(
  reads: SubscriberReads,
  source: MonitorRequest['source'],
  subscriber: { readonly kind: 'session' | 'issue'; readonly id: string },
  /** `person`, or the agent that asks for itself; an agent without a session has no id. */
  caller: 'person' | { readonly sessionId: SessionId | undefined },
): Promise<Checked<string>> {
  if (source.kind === 'none') return { ok: true, value: '' }
  const userId =
    subscriber.kind === 'session'
      ? (await reads.sessionsByIds([asSessionId(subscriber.id)]))[0]?.ownerUserId
      : (await reads.issue(asIssueId(subscriber.id)))?.ownerUserId
  let ref = source.ref
  if (source.kind === 'mine') {
    if (caller !== 'person' && caller.sessionId === undefined)
      return forbidden('only a person or the away-mode overseer may watch all of a person’s work')
    ref ||= userId ?? ''
  } else {
    const own = (await placesOf(reads, subscriber))[source.kind as 'repo' | 'machine' | 'plan']
    if (own === undefined) return bad(`the subscriber uses no ${source.kind}`)
    if (source.kind === 'machine' && ref && ref !== own) {
      const machine = (await reads.store.machines.listMachines()).find((m) => m.id === own)
      if (machine?.name === ref) ref = own
    }
    ref ||= own
  }
  const refusal = await watchRefusal(
    reads.store,
    {
      sourceKind: source.kind,
      sourceRef: ref,
      ...(caller !== 'person' && caller.sessionId ? { createdBySessionId: caller.sessionId } : {}),
    },
    { userId, places: async () => Object.values(await placesOf(reads, subscriber)) },
  )
  return refusal ? forbidden(refusal) : { ok: true, value: ref }
}
