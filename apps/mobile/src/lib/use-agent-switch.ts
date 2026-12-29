import { issueAgentKind, issueAgentLabel, modelName } from '@podium/client-core/agent-models'
import { randomUUID } from '@podium/client-core/id'
import { useCommands, useHarnessDescriptors, useModelCatalog } from '@podium/client-core/react'
import type { AgentSwitchChoice, AgentSwitchMessage } from '@podium/client-core/spawn-agent'
import {
  type AgentSwitchNotice,
  agentSwitchedTo,
  agentSwitchNotice,
} from '@podium/client-core/values'
import type { SessionModel } from '@podium/client-graph/models'
import { awaitEffect, effectShortfall } from '@podium/client-graph/write/await-effect'
import { asSessionId, type SessionId } from '@podium/model'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useMobilePoolNow } from '../client/mobile-pool'
import type { MobileTrpc } from '../client/trpc'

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

interface SwitchState {
  readonly of: SessionId
  readonly armed: AgentSwitchChoice | null
  readonly sending: boolean
  readonly problem: string | null
}
const nothing = (of: SessionId): SwitchState => ({ of, armed: null, sending: false, problem: null })

/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, FROM THE PHONE'S COMPOSER (POD-137): the web's
 * `features/chat/use-agent-switch.ts`.
 *
 * A pick arms the next message and changes nothing yet. Sending makes one `session.switch-agent`
 * record with the choice and the message; the field keeps its text until that record has
 * succeeded. Then this phone opens the session the conversation goes on in.
 */
export function useAgentSwitch(input: {
  session: SessionModel | undefined
  sessionId: SessionId
  /** This chat is on screen: only then does it move to the new session. */
  active: boolean
  turnActive: boolean
  /** Without it the notice says where the conversation went and offers no button. */
  onOpenSession: ((sessionId: SessionId) => void) | undefined
}): AgentSwitch {
  const { session, sessionId, turnActive, onOpenSession } = input
  const { switchAgent, cancelEffect } = useCommands<MobileTrpc>().sessions
  const poolNow = useMobilePoolNow()
  const [state, setState] = useState<SwitchState>(() => nothing(sessionId))
  // The session screen reuses one conversation for every session: a pick is of its own session.
  const mine = state.of === sessionId ? state : nothing(sessionId)
  const patch = useCallback(
    (next: Partial<Omit<SwitchState, 'of'>>) =>
      // An answer that arrives once another session is shown is not about that one.
      setState((current) => (current.of === sessionId ? { ...current, ...next } : current)),
    [sessionId],
  )
  // Read when the switch has been made, which can be a whole turn after the press.
  const shown = useRef<SessionId | null>(null)
  const open = useRef(onOpenSession)
  open.current = onOpenSession
  useEffect(() => {
    shown.current = input.active ? sessionId : null
    return () => {
      shown.current = null
    }
  }, [input.active, sessionId])
  // Two taps in one frame both read `sending` as false.
  const leaving = useRef(new Set<SessionId>()).current

  const catalog = useModelCatalog(session?.machineId ?? undefined)
  const { served } = useHarnessDescriptors<MobileTrpc>(session?.machineId ?? undefined)
  const record = session?.agentSwitch
  const own = issueAgentKind(session?.agentKind)
  const nameOf = (choice: AgentSwitchChoice): string => {
    const agent = issueAgentLabel(choice.agentKind, served)
    if (choice.agentKind !== session?.agentKind || !choice.model || !own) return agent
    return modelName(own, choice.model, catalog[own], served)
  }
  const said = session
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
  const notice: AgentSwitchNotice | undefined =
    said?.action === 'open' && !onOpenSession
      ? { kind: said.kind, title: said.title, detail: said.detail }
      : said

  const send = useCallback<AgentSwitch['send']>(
    async (message) => {
      const choice = mine.armed
      if (choice === null || leaving.has(sessionId)) return false
      leaving.add(sessionId)
      patch({ sending: true, problem: null })
      try {
        const id = await switchAgent(sessionId, choice, {
          ...message,
          messageId: `msg_${randomUUID()}`,
          newSessionId: asSessionId(randomUUID()),
        })
        const pool = poolNow()
        if (!pool) throw new Error('No word yet on the change; check the session.')
        const ended = await awaitEffect(pool, id)
        if (ended.status !== 'succeeded') {
          patch({ sending: false, problem: effectShortfall(ended) ?? null })
          return false
        }
        patch({ sending: false, armed: null })
        const to = agentSwitchedTo(ended, sessionId)
        if (to !== undefined && shown.current === sessionId) open.current?.(asSessionId(to))
        return true
      } catch (error) {
        patch({
          sending: false,
          problem: error instanceof Error ? error.message : 'The agent could not be changed.',
        })
        return false
      } finally {
        leaving.delete(sessionId)
      }
    },
    [mine.armed, patch, switchAgent, sessionId, poolNow, leaving],
  )

  return {
    armed: mine.armed,
    arm: (armed) => setState({ ...nothing(sessionId), armed }),
    busy: mine.sending || record?.inFlight === true,
    notice,
    act: () => {
      if (notice?.action === 'undo') setState(nothing(sessionId))
      else if (notice?.action === 'cancel' && record)
        // Not cancelled: the line keeps saying it is on its way, with its Cancel.
        void cancelEffect(record.id).catch(() => {})
      else if (notice?.action === 'open') {
        const to = agentSwitchedTo(record, sessionId)
        if (to) onOpenSession?.(asSessionId(to))
      }
    },
    send,
  }
}
