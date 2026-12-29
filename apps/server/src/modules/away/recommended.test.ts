import type { InteractionAskSpec } from '@podium/protocol'
import { expect, it } from 'vitest'
import { recommendedAction, recommendedAnswer } from './recommended'

const question = (labels: string[][], multiSelect = false): InteractionAskSpec => ({
  kind: 'question',
  payload: {
    v: 1,
    questions: labels.map((options) => ({
      question: 'Which?',
      multiSelect,
      previewLayout: false,
      options: options.map((label) => ({ label })),
    })),
  },
})

it('takes the option marked as recommended, wherever it stands, for each question of a menu', () => {
  expect(
    recommendedAnswer(
      question([
        ['Redis', 'Postgres (Recommended)'],
        ['A', 'B'],
      ]),
    ),
  ).toEqual({
    kind: 'question',
    selections: [{ optionIndices: [2] }, { optionIndices: [1] }],
  })
})

it('takes every marked option only where a menu takes several', () => {
  const marked = ['A (recommended)', 'B', 'C (Recommendation)']
  expect(recommendedAnswer(question([marked], true))).toMatchObject({
    selections: [{ optionIndices: [1, 3] }],
  })
  expect(recommendedAnswer(question([marked]))).toMatchObject({
    selections: [{ optionIndices: [1] }],
  })
})

it('has no answer for a menu it cannot read, a sign-in, or a turn that would fail again', () => {
  expect(recommendedAnswer(question([[]]))).toBeNull()
  expect(
    recommendedAnswer({ kind: 'login', payload: { v: 1 } } as unknown as InteractionAskSpec),
  ).toBeNull()
  expect(
    recommendedAnswer({
      kind: 'recovery',
      payload: { v: 1, reason: 'context-overflow', prompt: '', offered: ['full-resume'] },
    }),
  ).toBeNull()
})

it('allows a permission once, though always is offered', () => {
  expect(
    recommendedAnswer({
      kind: 'permission',
      payload: { v: 1, toolName: 'Bash', canAlwaysAllow: true },
    }),
  ).toEqual({ kind: 'permission', decision: 'allow-once' })
})

it('takes the first action of an offer that needs no words from the person', () => {
  const back = { label: 'Send back', prompt: 'Change:', input: true }
  const merge = { label: 'Merge', prompt: 'Merge it' }
  expect(recommendedAction({ actions: [back, merge] })).toBe(merge)
  expect(recommendedAction({ actions: [back] })).toBeUndefined()
})
