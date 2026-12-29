import type { AgentSwitchChoice } from '../spawn-agent'

/**
 * WHAT THE COMPOSER SAYS ABOUT A CHANGE OF AGENT OR MODEL (POD-127), on the desktop and the phone.
 *
 * Picking another agent changes nothing by itself: it arms the next message. The line above the
 * field says where that message goes, then that the change is on its way, then why it was not made.
 */

/** A `session.switch-agent` record, as far as the composer reads it. */
export interface AgentSwitchRecord {
  readonly id: string
  readonly status: string
  readonly inFlight: boolean
  readonly input?: unknown
  readonly result?: unknown
  readonly error?: { readonly message?: string } | null | undefined
}

export interface AgentSwitchNotice {
  readonly kind: 'armed' | 'switching' | 'failed' | 'continued'
  readonly title: string
  readonly detail: string
  /** `undo` the pick, `cancel` the record, or `open` the session it goes on in. */
  readonly action?: 'undo' | 'cancel' | 'open'
}

/** The choice a record carries; undefined for a record without one. */
export function agentSwitchChoiceOf(
  record: Pick<AgentSwitchRecord, 'input'> | undefined,
): AgentSwitchChoice | undefined {
  const input = record?.input as Partial<AgentSwitchChoice> | null | undefined
  return typeof input?.agentKind === 'string' ? (input as AgentSwitchChoice) : undefined
}

/** The other session this conversation went on in, once it did. */
export function agentSwitchedTo(
  record: AgentSwitchRecord | undefined,
  sessionId: string,
): string | undefined {
  if (record?.status !== 'succeeded') return undefined
  const to = (record.result as { sessionId?: unknown } | null | undefined)?.sessionId
  return typeof to === 'string' && to !== sessionId ? to : undefined
}

export function agentSwitchNotice(input: {
  readonly sessionId: string
  readonly agentKind: string
  /** What the next message goes to; null while nothing is picked. */
  readonly armed: AgentSwitchChoice | null
  /** The session's latest record. */
  readonly record: AgentSwitchRecord | undefined
  /** This device sent it and its record has not arrived yet. */
  readonly sending: boolean
  /** Why this device's own last try was not made. */
  readonly problem: string | null
  readonly turnActive: boolean
  /** The choice in words: the agent, or the model when the agent stays. */
  readonly nameOf: (choice: AgentSwitchChoice) => string
  readonly agentName: string
}): AgentSwitchNotice | undefined {
  const { armed, record, agentKind, agentName, nameOf } = input
  const waiting = record?.inFlight === true
  const going = waiting ? (agentSwitchChoiceOf(record) ?? armed) : input.sending ? armed : null
  if (going) {
    return {
      kind: 'switching',
      title: `Switching to ${nameOf(going)}`,
      detail: input.turnActive
        ? 'after this turn. Stop the turn to switch now'
        : 'your message goes with it',
      ...(waiting && record.status === 'pending' ? { action: 'cancel' as const } : {}),
    }
  }
  if (input.problem !== null) {
    return {
      kind: 'failed',
      title: 'Not switched',
      detail: `${input.problem.replace(/\.$/, '')}. Your message is still here`,
      ...(armed ? { action: 'undo' as const } : {}),
    }
  }
  if (armed) {
    return {
      kind: 'armed',
      title: `Next message goes to ${nameOf(armed)}`,
      detail:
        armed.agentKind === agentKind
          ? `${agentName} restarts and keeps this conversation`
          : `with the latest messages as context. ${agentName} stops`,
      action: 'undo',
    }
  }
  if (agentSwitchedTo(record, input.sessionId) !== undefined) {
    const choice = agentSwitchChoiceOf(record)
    return {
      kind: 'continued',
      title: choice ? `Continued with ${nameOf(choice)}` : 'Continued with another agent',
      detail: 'the conversation goes on there',
      action: 'open',
    }
  }
  return undefined
}
