/** The apps say before a person leaves what only they can answer, by the model's rule. What the
 *  server then holds must be the same prompts. */
import { InteractionKind, podiumCanAnswer as shared } from '@podium/model/pending-interaction'
import { expect, it } from 'vitest'
import { podiumCanAnswer } from '../interactions/service'

it('the server and the apps agree on what Podium can answer', () => {
  const reasons = ['cache-miss', 'trust-prompt', 'context-overflow', 'unknown', undefined]
  for (const kind of InteractionKind.options)
    for (const answerable of ['structured', 'keystroke-emulated'] as const)
      for (const reason of reasons) {
        const ask = { kind, answerable, payload: { reason } }
        expect(podiumCanAnswer(ask as never), JSON.stringify(ask)).toBe(shared(ask))
      }
})
