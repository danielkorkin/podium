/**
 * GOING ON WITH ANOTHER AGENT OR MODEL, IN THE SAME CONVERSATION (POD-127): the request half.
 *
 * A person picks another agent or model in the composer and sends a message. The record holds
 * that message with the choice, so both happen or neither does. What it does when it runs is in
 * `session-switch-agent-effect.ts`. It waits, with no deadline, for its machine and for the turn
 * in progress; until then the person can cancel it.
 *
 * A model the running agent can change by itself is not this: that is `session.configure`.
 */
import {
  AgentKind,
  asSessionId,
  CredentialIdField,
  containsMessageContextMarker,
  MessageId,
  NewSessionId,
  type SessionId,
} from '@podium/model'
import { RuntimeAttachmentRef } from '@podium/protocol/daemon'
import { z } from 'zod'
import { onBehalfOfUser } from '../../command-principal'
import { defineEffectKind } from '../effects/kinds'
import { maySessionCommand } from './model-commands'

export const SESSION_SWITCH_AGENT_KIND = 'session.switch-agent' as const

export const SessionSwitchAgentInput = z
  .object({
    /** The agent that goes on: the session's own for a change of model alone. */
    agentKind: AgentKind,
    model: z.string().min(1).max(200).optional(),
    effort: z.string().min(1).max(64).optional(),
    /** The credential the new agent runs on; absent, the person's default for it. */
    credentialId: CredentialIdField.nullable().optional(),
    /** The person's message, the first turn after the switch. Never published. */
    text: z.string().max(32_768),
    attachments: z.array(RuntimeAttachmentRef).min(1).max(20).optional(),
    /** The message's own id, minted on the device as for any chat send. */
    messageId: MessageId,
    /** The session another agent goes on in, minted on the device so it can open it. */
    newSessionId: NewSessionId,
  })
  .strict()
export type SessionSwitchAgentInput = z.infer<typeof SessionSwitchAgentInput>

/** The role and its rights belong to that one session, and Podium replaces it itself (POD-154). */
const ROLE_KEEPS_AGENT = 'The Overseer keeps its agent and model until this time away is over.'

export const sessionSwitchAgentKind = defineEffectKind<SessionSwitchAgentInput>({
  kind: SESSION_SWITCH_AGENT_KIND,
  input: SessionSwitchAgentInput as unknown as z.ZodType<SessionSwitchAgentInput>,
  deadlineMs: null,
  // A person's choice in the composer; an agent hands work on with a spawn.
  target: async (target, principal, ctx) =>
    principal.kind === 'user' ? await maySessionCommand(ctx.store, target, principal) : undefined,
  admit: async (input, target, principal, ctx) => {
    const row = await ctx.store.sessions.getSession(target.id as SessionId)
    if (!row) return { kind: 'target-not-found' }
    const invalid = (message: string) => ({ kind: 'invalid' as const, message })
    const conflict = (message: string) => ({ kind: 'conflict' as const, message })
    if (input.text.trim() === '' && !input.attachments?.length)
      return invalid('Write a message for the agent to go on with.')
    if (containsMessageContextMarker(input.text))
      return invalid('This message has a line Podium uses for its own notes. Remove it to send.')
    if (row.agentKind === 'shell' || input.agentKind === 'shell')
      return invalid('A shell has no conversation to go on with.')
    if (row.role) return conflict(ROLE_KEEPS_AGENT)
    if (row.archived) return conflict('This session is archived.')
    if (row.handoffTargetMachineId)
      return conflict('The session is moving to another machine; try again when it is there.')
    if (input.agentKind === row.agentKind) {
      if (input.model === undefined && input.effort === undefined)
        return invalid('Pick another agent, model or effort.')
      return undefined
    }
    // The new session belongs to whoever owns the conversation.
    if (row.ownerUserId !== onBehalfOfUser(principal))
      return conflict('Only the person whose session this is can change its agent.')
    if (row.workflowRunId) return conflict('A workflow runs this session and chooses its agent.')
    if ((await ctx.store.sessions.getSession(asSessionId(input.newSessionId))) !== undefined)
      return conflict('That session already exists.')
    return undefined
  },
})
