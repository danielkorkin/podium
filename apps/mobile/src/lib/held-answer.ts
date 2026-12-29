import type { SessionAnswer } from '@podium/client-core/spawn-agent'

type WithoutQuestion<T> = T extends unknown ? Omit<T, 'interactionId'> : never

/** An answer that does not say which question it is for: the hold adds that itself. */
export type HeldAnswer = WithoutQuestion<SessionAnswer>

/**
 * The answer, tied to the question the person saw. The server refuses it when that question is
 * closed, so it can never press a button of the next one. Whatever id the answer carried is
 * overwritten: an answer without its question, or with another's, cannot be sent.
 */
export function answerTo(interactionId: string, answer: HeldAnswer): SessionAnswer {
  if (!interactionId) throw new Error('An answer needs the question it is for')
  return { ...answer, interactionId } as SessionAnswer
}
