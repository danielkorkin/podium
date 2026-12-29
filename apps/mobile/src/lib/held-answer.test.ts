import type { SessionAnswer } from '@podium/client-core/spawn-agent'
import { expect, it } from 'vitest'
import { answerTo } from './held-answer'

it('names the question in every kind of answer, skip too', () => {
  for (const answer of [
    { via: 'menu', choices: [{ optionIndices: [1] }] },
    { via: 'menu', skip: true },
    { via: 'interaction', text: 'Keep it' },
  ] as const)
    expect(answerTo('ask-1', answer)).toEqual({ ...answer, interactionId: 'ask-1' })
})

it('replaces another question’s id and refuses to go without one', () => {
  const other: SessionAnswer = { via: 'menu', interactionId: 'ask-0', skip: true }
  expect(answerTo('ask-1', other).interactionId).toBe('ask-1')
  expect(() => answerTo('', { via: 'menu', skip: true })).toThrow()
})
