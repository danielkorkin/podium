import { describe, expect, it } from 'vitest'
import { type AgentSwitchRecord, agentSwitchNotice } from './agent-switch'

const base = {
  sessionId: 'old',
  agentKind: 'claude-code',
  armed: null,
  record: undefined,
  sending: false,
  problem: null,
  turnActive: false,
  nameOf: (choice: { agentKind: string; model?: string }) =>
    choice.agentKind === 'codex' ? 'Codex' : (choice.model ?? 'Claude'),
  agentName: 'Claude',
}
const codex = { agentKind: 'codex' as const }
const record = (over: Partial<AgentSwitchRecord>): AgentSwitchRecord => ({
  id: 'eff_1',
  status: 'pending',
  inFlight: true,
  input: codex,
  ...over,
})

describe('what the composer says about a change of agent', () => {
  it('says nothing until something is picked', () => {
    expect(agentSwitchNotice(base)).toBeUndefined()
  })

  it('says where the next message goes, and what happens to this agent', () => {
    expect(agentSwitchNotice({ ...base, armed: codex })).toMatchObject({
      kind: 'armed',
      title: 'Next message goes to Codex',
      action: 'undo',
    })
    expect(
      agentSwitchNotice({ ...base, armed: { agentKind: 'claude-code', model: 'Opus' } })?.detail,
    ).toBe('Claude restarts and keeps this conversation')
  })

  it('can be cancelled only while it waits', () => {
    const waiting = { ...base, armed: codex, turnActive: true }
    expect(agentSwitchNotice({ ...waiting, record: record({}) })).toMatchObject({
      kind: 'switching',
      detail: 'after this turn. Stop the turn to switch now',
      action: 'cancel',
    })
    expect(
      agentSwitchNotice({ ...waiting, record: record({ status: 'running' }) }),
    ).not.toHaveProperty('action')
  })

  it('keeps the pick when it failed, and says why', () => {
    expect(
      agentSwitchNotice({ ...base, armed: codex, problem: 'That agent is not installed.' }),
    ).toEqual({
      kind: 'failed',
      title: 'Not switched',
      detail: 'That agent is not installed. Your message is still here',
      action: 'undo',
    })
  })

  it('points to the session it went on in, and not to itself', () => {
    const done = { status: 'succeeded', inFlight: false }
    expect(
      agentSwitchNotice({ ...base, record: record({ ...done, result: { sessionId: 'new' } }) }),
    ).toMatchObject({ kind: 'continued', title: 'Continued with Codex', action: 'open' })
    expect(
      agentSwitchNotice({ ...base, record: record({ ...done, result: { sessionId: 'old' } }) }),
    ).toBeUndefined()
  })
})
