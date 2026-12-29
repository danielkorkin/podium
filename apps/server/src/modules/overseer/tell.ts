/**
 * `podium overseer tell` (POD-163): the overseer's next-turn message to a session, or to whoever of
 * its person works on a task. It wakes a parked session. The sender's name, its freedom from the wake
 * cooldown and its own brake are the message service's (`messages/service.ts`).
 */
import { asSessionId, type SessionId, type UserId } from '@podium/model'
import type { ApiServices } from '../../api-services'
import type { CommandPrincipal } from '../../command-principal'
import type { SessionStore } from '../../store'
import { MailRefusal } from '../messages/refusal'
import { senderFromPrincipal } from '../messages/service'
import type { MessageWriter } from '../messages/writer'

export interface Told {
  /** As it was named in the command. */
  readonly to: string
  readonly ok: boolean
  readonly sessionId?: SessionId
  readonly messageId?: string
  readonly disposition?: string
  /** Why it was not sent. */
  readonly reason?: string
}

export interface TellPorts {
  readonly store: SessionStore
  readonly services: Pick<ApiServices, 'messages' | 'issues' | 'sessionRecords'>
}

/** The session of this person that `ref` names, itself or through its task. */
export async function sessionToTell(
  { store, services }: TellPorts,
  person: UserId,
  ref: string,
): Promise<SessionId | { reason: string }> {
  const named = await store.sessions.getSession(asSessionId(ref))
  if (named && !named.deletedAt)
    return named.ownerUserId === person && !named.role
      ? named.id
      : { reason: 'it is not a session you oversee' }
  const { reports } = services.issues
  const issue = await reports
    .resolveRef(ref)
    .then(async (id) => await reports.getMeta(id))
    .catch(() => null)
  if (!issue || issue.deletedAt) return { reason: 'there is no such session or task' }
  const able = (await services.sessionRecords.factsByIssue(issue.worktreePath, issue.id))
    .filter(
      (one) =>
        one.ownerUserId === person &&
        !one.archived &&
        !one.role &&
        one.agentKind !== 'shell' &&
        one.status !== 'exited',
    )
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
  const one =
    able.find(({ sessionId }) => sessionId === issue.coordinatorSessionId) ??
    able.find(({ status }) => status !== 'hibernated') ??
    able[0]
  return one?.sessionId ?? { reason: 'none of your person’s agents works on that task' }
}

export async function tell(
  ports: TellPorts,
  writer: MessageWriter,
  principal: CommandPrincipal,
  person: UserId,
  input: { readonly to: readonly string[]; readonly text: string; readonly expectReply?: boolean },
): Promise<Told[]> {
  const told: Told[] = []
  const reached = new Set<SessionId>()
  for (const to of new Set(input.to)) {
    const sessionId = await sessionToTell(ports, person, to)
    if (typeof sessionId !== 'string') {
      told.push({ to, ok: false, ...sessionId })
      continue
    }
    if (reached.has(sessionId)) continue
    reached.add(sessionId)
    try {
      const sent = await ports.services.messages.sendInTransaction(
        writer,
        senderFromPrincipal(principal),
        {
          to: { kind: 'session', id: sessionId },
          kind: 'message',
          urgency: 'next-turn',
          lifecycle: 'wake',
          body: input.text,
          ...(input.expectReply ? { expectsResponse: true } : {}),
        },
      )
      told.push({
        to,
        ok: sent.ok,
        sessionId,
        messageId: sent.message.id,
        disposition: sent.disposition,
        ...(sent.reason ? { reason: sent.reason } : {}),
      })
    } catch (error) {
      // Refused before anything was written: the others are still told.
      if (!(error instanceof MailRefusal)) throw error
      told.push({ to, ok: false, sessionId, reason: error.message })
    }
  }
  return told
}
