import { issueAgentKind, issueAgentLabel, modelLabel } from '@podium/client-core/agent-models'
import { randomUUID } from '@podium/client-core/id'
import { useCommands } from '@podium/client-core/react'
import type { AgentSwitchChoice, AgentSwitchMessage } from '@podium/client-core/spawn-agent'
import {
  type AgentSwitchNotice,
  agentSwitchedTo,
  agentSwitchNotice,
} from '@podium/client-core/values'
import type { SessionModel } from '@podium/client-graph/models'
import { awaitEffect, effectShortfall } from '@podium/client-graph/write/await-effect'
import type { SessionId } from '@podium/model'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Trpc } from '@/app/trpc'
import { useHarnessDescriptors } from '@/lib/use-harness-descriptors'
import { useModelCatalog } from '@/lib/use-model-catalog'
import type { WebConversation } from './use-conversation'

export interface AgentSwitch {
  /** What the next message goes to; null while it goes to this session's own agent. */
  readonly armed: AgentSwitchChoice | null
  arm(choice: AgentSwitchChoice | null): void
  /** On its way: nothing can be picked or sent. */
  readonly busy: boolean
  readonly notice: AgentSwitchNotice | undefined
  act(): void
  /** Send the message to the armed choice. True once the conversation goes on with it. */
  send(message: Pick<AgentSwitchMessage, 'text' | 'attachments'>): Promise<boolean>
}

/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, FROM THE COMPOSER (POD-127).
 *
 * A pick arms the next message and changes nothing yet. Sending makes one
 * `session.switch-agent` record with the choice and the message; the field keeps its text until
 * that record has succeeded, so whatever goes wrong the words are still there. Then this device
 * opens the session the conversation goes on in.
 */
export function useAgentSwitch(input: {
  conversation: WebConversation
  session: SessionModel | undefined
  sessionId: SessionId
  /** This chat is on screen: only then does it move to the new session. */
  active: boolean
  turnActive: boolean
}): AgentSwitch {
  const { conversation, session, sessionId, turnActive } = input
  const { switchAgent, cancelEffect } = useCommands<Trpc>().sessions
  const [state, setState] = useState<{
    of: SessionId
    armed: AgentSwitchChoice | null
    sending: boolean
    problem: string | null
  }>({ of: sessionId, armed: null, sending: false, problem: null })
  // The phone-sized panel reuses one composer for every session: a pick is of its own session.
  const mine =
    state.of === sessionId ? state : { of: sessionId, armed: null, sending: false, problem: null }
  const patch = useCallback(
    (next: Partial<Omit<typeof state, 'of'>>) =>
      setState((current) => ({
        ...(current.of === sessionId ? current : { armed: null, sending: false, problem: null }),
        ...next,
        of: sessionId,
      })),
    [sessionId],
  )
  const shown = useRef<SessionId | null>(null)
  useEffect(() => {
    shown.current = input.active ? sessionId : null
    return () => {
      shown.current = null
    }
  }, [input.active, sessionId])

  const catalog = useModelCatalog(session?.machineId)
  const { served } = useHarnessDescriptors(session?.machineId)
  const record = session?.agentSwitch
  const own = issueAgentKind(session?.agentKind)
  const nameOf = (choice: AgentSwitchChoice): string => {
    const agent = issueAgentLabel(choice.agentKind, served)
    if (choice.agentKind !== session?.agentKind) return agent
    if (!choice.model || !own) return agent
    return modelLabel(own, choice.model, catalog[own], served)
  }
  const notice = session
    ? agentSwitchNotice({
        sessionId,
        agentKind: session.agentKind,
        agentName: issueAgentLabel(session.agentKind, served),
        armed: mine.armed,
        record,
        sending: mine.sending,
        problem: mine.problem,
        turnActive,
        nameOf,
      })
    : undefined

  const send = useCallback<AgentSwitch['send']>(
    async (message) => {
      const choice = mine.armed
      if (choice === null || mine.sending) return false
      patch({ sending: true, problem: null })
      try {
        const id = await switchAgent(sessionId, choice, {
          ...message,
          messageId: `msg_${randomUUID()}`,
          newSessionId: randomUUID() as SessionId,
        })
        const ended = await awaitEffect(conversation.pool, id)
        if (ended.status !== 'succeeded') {
          patch({ sending: false, problem: effectShortfall(ended) ?? null })
          return false
        }
        patch({ sending: false, armed: null })
        const to = agentSwitchedTo(ended, sessionId)
        if (to !== undefined && shown.current === sessionId)
          conversation.runtime.ui.navigateToSession(to)
        return true
      } catch (error) {
        patch({
          sending: false,
          problem: error instanceof Error ? error.message : 'The agent could not be changed.',
        })
        return false
      }
    },
    [mine.armed, mine.sending, patch, switchAgent, sessionId, conversation],
  )

  return {
    armed: mine.armed,
    arm: (armed) => patch({ armed, problem: null }),
    busy: mine.sending || record?.inFlight === true,
    notice,
    act: () => {
      if (notice?.action === 'undo') patch({ armed: null, problem: null })
      else if (notice?.action === 'cancel' && record) void cancelEffect(record.id)
      else if (notice?.action === 'open') {
        const to = agentSwitchedTo(record, sessionId)
        if (to) conversation.runtime.ui.navigateToSession(to)
      }
    },
    send,
  }
}
