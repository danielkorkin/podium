/**
 * THE OVERSEER'S RUNS AND THEIR LOG (POD-154; docs/design/POD-149-overseer.md §1, §4).
 *
 * A run is one time a person was away with away mode on: the session that oversaw their work and
 * the handover it left. Its entries are what happened in it. Both belong to one person, and only
 * that person's devices receive them: each feed id names its owner first, and the record's class
 * is per-user state. The server is the only writer.
 *
 * Synced as the records `overseerRun` and `overseerEntry`, loaded on demand.
 */

import { z } from 'zod'
import { asUserId, type UserId, UserIdField } from '../ids'
import { joinKeyParts, splitKeyParts } from '../ids/keys'

/** `sessions.role` of the agent that oversees a person's work while they are away. */
export const OVERSEER_ROLE = 'overseer'

/** What an entry records. An older client still lists a kind it does not know. */
export const OVERSEER_ENTRY_KINDS = [
  /** Podium took the option an agent recommended. */
  'accepted',
  /** The overseer answered with a judgement. */
  'decided',
  /** The overseer started, stopped, restarted or staged something. */
  'moved',
  /** Something worth telling. */
  'noted',
  /** An agent cannot go on without the person. */
  'blocked',
  /** A prompt or finished work the policy keeps for the person. It can be raised to blocked. */
  'held',
  /** A message from the person, and the overseer's reply. */
  'asked',
  'said',
] as const
export type OverseerEntryKind = (typeof OVERSEER_ENTRY_KINDS)[number]

export const OVERSEER_ENTRY_STATES = ['open', 'answered', 'cleared'] as const
export type OverseerEntryState = (typeof OVERSEER_ENTRY_STATES)[number]

/** Who wrote a handover: the overseer, or Podium from the run's entries. */
export const OVERSEER_HANDOVER_SOURCES = ['overseer', 'log'] as const
export type OverseerHandoverSource = (typeof OVERSEER_HANDOVER_SOURCES)[number]

/** One run as a client sees it (synced record `overseerRun`). */
export const OverseerRunWire = z.object({
  runId: z.string().min(1),
  ownerUserId: UserIdField,
  startedAt: z.string(),
  /** Absent while the run is open. */
  endedAt: z.string().optional(),
  /** The person came back and the overseer was asked for its handover. */
  handoverAskedAt: z.string().optional(),
  /** Its session now, and how many sessions the run has had. */
  sessionId: z.string().optional(),
  starts: z.number().int(),
  handover: z.string().optional(),
  /** `overseer` | `log`. */
  handoverSource: z.string().optional(),
})
export type OverseerRunWire = z.infer<typeof OverseerRunWire>

/** One entry of a run as a client sees it (synced record `overseerEntry`). */
export const OverseerEntryWire = z.object({
  entryId: z.string().min(1),
  runId: z.string().min(1),
  ownerUserId: UserIdField,
  /** An {@link OverseerEntryKind}; open. */
  kind: z.string(),
  body: z.string(),
  createdAt: z.string(),
  sessionId: z.string().optional(),
  issueId: z.string().optional(),
  promptId: z.string().optional(),
  needs: z.string().optional(),
  why: z.string().optional(),
  options: z.array(z.string()).optional(),
  /** An {@link OverseerEntryState}, on an entry that waits for the person; open. */
  state: z.string().optional(),
  answer: z.string().optional(),
  settledAt: z.string().optional(),
})
export type OverseerEntryWire = z.infer<typeof OverseerEntryWire>

/** What an entry needs when Podium has no way to answer its prompt: no answer can be given anywhere
 *  but in the session itself. */
export const OVERSEER_ANSWER_IN_SESSION = 'You can answer it only in the session itself.'

export const isAnsweredInSession = (entry: Pick<OverseerEntryWire, 'needs'>): boolean =>
  entry.needs === OVERSEER_ANSWER_IN_SESSION

/** An offer has no id of its own: its session, and when it was made. What `promptId` says of one. */
export const offerPromptId = (sessionId: string, createdAt: string): string =>
  `offer:${sessionId}:${createdAt}`

export const isOfferPromptId = (id: string): boolean => id.startsWith('offer:')

/** A run's or an entry's id: its time first, so ids in order are times in order. */
export function overseerId(at: string, unique: string): string {
  return `${at}_${unique}`
}

const ROW_SEP = '\n'

/** The feed id of a run or an entry names the owner, so visibility reads it from the id. */
export function overseerRowId(ownerUserId: string, id: string): string {
  return joinKeyParts(ROW_SEP, [ownerUserId, id])
}

/** Inverse of {@link overseerRowId}. Throws on a malformed id. */
export function parseOverseerRowId(rowId: string): { userId: UserId; id: string } {
  const [user, id] = splitKeyParts(ROW_SEP, rowId, 2) as [string, string]
  if (user === '' || id === '') {
    throw new Error(`malformed overseer row id: ${JSON.stringify(rowId)}`)
  }
  return { userId: asUserId(user), id }
}
