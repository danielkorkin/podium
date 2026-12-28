/**
 * AFTER A USED-UP PLAN (POD-20): THE OFFER AND THE CHOICE.
 *
 * `sessions.limitOffer` answers what a person can do with a session that stopped because its plan
 * is used up: another credential for the same harness, another harness, or waiting for the reset.
 * `sessions.continueAfterLimit` does the one they chose. The server chooses none of them, but a
 * Claude Code session already waits for the reset, and `cancel-wait` ends that.
 *
 * The choice names the stop it answers (`stop`, the moment the session stopped). A card left open
 * while the session went on, or stopped again, is refused instead of acting on another stop.
 *
 * The handler is `apps/server/src/modules/sessions/after-limit.ts`.
 */

import {
  AgentKind,
  boundedArray,
  CredentialIdField,
  SessionIdField,
  WIRE_SHORT_LIST_MAX,
} from '@podium/model'
import { z } from 'zod'
import type { CommandDef } from '../framework'

const Instant = z.string().datetime()

export const sessionLimitOfferInput = z.object({ sessionId: SessionIdField })

/** What is left of an account's plan, from its machine's last reading: its tightest window. */
export const RemainingQuota = z.object({
  /** 0 to 100. */
  remainingPercent: z.number().min(0).max(100),
  /** The window's name ("5-hour", "Weekly"). */
  window: z.string().max(200),
  resetsAt: Instant.optional(),
  /** When the machine read it from the provider. */
  readAt: Instant,
})
export type RemainingQuota = z.infer<typeof RemainingQuota>

/** One way to go on. */
export const LimitAlternative = z.object({
  agentKind: AgentKind,
  /** `null`: the harness's own login on the session's machine. */
  credentialId: CredentialIdField.nullable(),
  /** The credential's label; absent for the harness's own login. */
  label: z.string().max(4096).optional(),
  /** Absent: not known. An API key has no plan to read, and some harnesses report none. */
  quota: RemainingQuota.optional(),
})
export type LimitAlternative = z.infer<typeof LimitAlternative>

export const LimitOffer = z.object({
  /** Names this stop; the choice sends it back. */
  stop: z.string().max(64),
  /** The provider's own sentence. */
  text: z.string().max(4096).optional(),
  /** When the plan resets, where the provider or the machine's reading says so. */
  resetsAt: Instant.optional(),
  /** The same conversation on another credential. */
  credentials: boundedArray(LimitAlternative, WIRE_SHORT_LIST_MAX),
  /** A new session with another harness, which starts from a summary. */
  agents: boundedArray(LimitAlternative, WIRE_SHORT_LIST_MAX),
  /** Whether Podium can save one `continue` for the reset. */
  canWait: z.boolean(),
  /** The session waits, by default or by choice: the one `continue` is sent at this time. */
  waitingUntil: Instant.optional(),
  /** Whether it waits is still being decided, and no record will say so: read the offer once more
   *  after this long. A delay, so the reader's clock does not matter. */
  readAgainInMs: z.number().int().positive().optional(),
  /** The session is being stopped so that the work can go on elsewhere. */
  moving: z.literal(true).optional(),
  /** The session it will go on in, where that is a new one. */
  movingTo: SessionIdField.optional(),
  /** The work already went on in this session. */
  continuedIn: SessionIdField.optional(),
})
export type LimitOffer = z.infer<typeof LimitOffer>

/** `null`: the session is not stopped on a used-up plan. */
export const sessionLimitOfferOutput = LimitOffer.nullable()

export const sessionContinueAfterLimitInput = z.object({
  sessionId: SessionIdField,
  /** The offer's `stop`. */
  stop: z.string().min(1).max(64),
  choice: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('credential'), credentialId: CredentialIdField.nullable() }),
    z.object({
      kind: z.literal('agent'),
      agentKind: AgentKind,
      credentialId: CredentialIdField.nullable(),
    }),
    z.object({ kind: z.literal('wait') }),
    z.object({ kind: z.literal('cancel-wait') }),
  ]),
})
export type SessionContinueAfterLimitInput = z.infer<typeof sessionContinueAfterLimitInput>

export const sessionContinueAfterLimitOutput = z.object({
  /** `agent`: the new session. */
  sessionId: SessionIdField.optional(),
  /** `wait`: when the one `continue` is sent. */
  waitingUntil: Instant.optional(),
})
export type SessionContinueAfterLimitOutput = z.infer<typeof sessionContinueAfterLimitOutput>

export const continueAfterLimit: CommandDef<typeof sessionContinueAfterLimitInput> = {
  input: sessionContinueAfterLimitInput,
  action: 'write',
  // Narrowed to the session's own owner by the private-class gate, as `switchCredential` is.
  policy: { resource: 'session', scope: 'owner-or-grant', action: 'write', machineVerb: 'use' },
  visibility: 'personal',
  exposure: ['trpc'],
  offline: 'online-only',
  redaction: {
    fields: [],
    note: 'Ids and a time. No credential’s secret crosses this command.',
  },
  conflict: 'cmd',
  decision:
    'trpc ONLY, a plain command: a person’s choice about which account pays for the next turn, so no agent makes it and it is never queued offline (it could act on a later stop). It is composed of commands that exist: the credential switch, the park, the launch record and one message.',
}
