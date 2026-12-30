/** The apps say before a person leaves what only they can answer, and the server offers answers, by
 *  the model's rule. What the server then refuses to deliver must be the same prompts. */
import { InteractionKind } from '@podium/model/pending-interaction'
import { expect, it } from 'vitest'
import { podiumCanAnswer, unsupportedAnswerReason } from '../interactions/service'

it('answers are offered for exactly the prompts whose answer the server delivers', () => {
  const reasons = ['cache-miss', 'trust-prompt', 'context-overflow', 'unknown', undefined]
  for (const kind of InteractionKind.options)
    for (const answerable of ['structured', 'keystroke-emulated'] as const)
      for (const reason of reasons) {
        const ask = { kind, answerable, payload: { reason } }
        const refused = unsupportedAnswerReason(ask as never, { structuredDelivery: true })
        expect(podiumCanAnswer(ask), JSON.stringify(ask)).toBe(refused === null)
      }
})
