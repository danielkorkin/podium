import type { SessionView } from '@podium/client-core/session-values'
import { describe, expect, it } from 'vitest'
import { choiceOutcome, pickModel, sessionChoiceFacts } from './session-choice'

const view = (over: Partial<SessionView> = {}) =>
  ({
    agentKind: 'claude-code',
    status: 'live',
    observedModel: 'opus',
    observedEffort: 'high',
    configureFields: [],
    ...over,
  }) as SessionView
const models = [
  { value: 'opus', label: 'Opus', efforts: ['low', 'high'] },
  { value: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
  { value: 'haiku', label: 'Haiku', efforts: ['low'] },
]
const facts = (over: Partial<SessionView> = {}) =>
  sessionChoiceFacts(view(over), 'claude-code', undefined)

describe('where a pick on the phone goes', () => {
  it('does nothing for what the session already runs on', () => {
    const own = facts()
    expect(choiceOutcome(own.current, own)).toEqual({ kind: 'none' })
  })

  it('arms another model at its own default effort where the agent cannot change its own', () => {
    const own = facts()
    expect(choiceOutcome(pickModel(own.current, 'sonnet', own, models), own)).toEqual({
      kind: 'arm',
      choice: { agentKind: 'claude-code', model: 'sonnet' },
    })
  })

  it('changes at once where the agent can, and keeps an effort only the new model has', () => {
    const own = facts({ configureFields: ['model', 'effort'] })
    expect(choiceOutcome(pickModel(own.current, 'sonnet', own, models), own)).toEqual({
      kind: 'configure',
      patch: { model: 'sonnet' },
    })
    expect(choiceOutcome(pickModel(own.current, 'haiku', own, models), own)).toEqual({
      kind: 'configure',
      patch: { model: 'haiku', effort: 'auto' },
    })
  })

  it('never sends an effort the agent does not take', () => {
    const own = facts({ configureFields: ['model'] })
    expect(choiceOutcome(pickModel(own.current, 'haiku', own, models), own)).toEqual({
      kind: 'configure',
      patch: { model: 'haiku' },
    })
  })

  it('arms where a sleeping agent could have changed itself', () => {
    const own = facts({ configureFields: ['model', 'effort'], status: 'hibernated' })
    expect(choiceOutcome(pickModel(own.current, 'sonnet', own, models), own).kind).toBe('arm')
  })

  it('leaves Auto to the other agent', () => {
    expect(choiceOutcome({ agentKind: 'codex', model: 'auto', effort: 'auto' }, facts())).toEqual({
      kind: 'arm',
      choice: { agentKind: 'codex' },
    })
  })
})
