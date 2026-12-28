import { describe, expect, it } from 'vitest'
import {
  AgentRules,
  agentLeftOpen,
  agentRouteText,
  describeFixedAgentRule,
  matchFixedAgentRule,
} from './agent-rules'

const rules = (...fixed: object[]) =>
  AgentRules.parse({
    fixed: fixed.map((rule, i) => ({ id: `r${i}`, profileId: `p${i}`, ...rule })),
  })
const pick = (
  set: AgentRules,
  task: Parameters<typeof matchFixedAgentRule>[1],
  exists = (_id: string) => true,
) => matchFixedAgentRule(set, task, exists)?.id

describe('fixed agent rules', () => {
  it('the first match in order wins', () => {
    const set = rules({ labels: ['docs'] }, { labels: ['docs', 'bug'] })
    expect(pick(set, { title: 't', labels: ['Docs'] })).toBe('r0')
    expect(pick(set, { title: 't', labels: ['bug'] })).toBe('r1')
    expect(pick(set, { title: 't', labels: ['other'] })).toBeUndefined()
  })

  it('needs every condition a rule sets', () => {
    const set = rules({ labels: ['docs'], types: ['decision'], repoIds: ['repo_a'] })
    const task = { title: 't', labels: ['docs'], type: 'decision', repoId: 'repo_a' }
    expect(pick(set, task)).toBe('r0')
    expect(pick(set, { ...task, type: 'task' })).toBeUndefined()
    expect(pick(set, { ...task, repoId: 'repo_b' })).toBeUndefined()
  })

  it('matches title words whole, not inside other words', () => {
    const set = rules({ titleWords: ['doc', 'data move', 'größe'] })
    expect(pick(set, { title: 'Fix the DOC.' })).toBe('r0')
    expect(pick(set, { title: 'Doctor view' })).toBeUndefined()
    expect(pick(set, { title: 'Plan a data-move now' })).toBe('r0')
    expect(pick(set, { title: 'Größe ändern' })).toBe('r0')
  })

  it('a rule with no condition, or only punctuation, matches nothing', () => {
    expect(pick(rules({}), { title: 'anything' })).toBeUndefined()
    expect(pick(rules({ titleWords: ['!!'] }), { title: 'wow !!' })).toBeUndefined()
  })

  it('skips a rule whose profile is gone', () => {
    const set = rules({ labels: ['docs'] }, { labels: ['docs'] })
    expect(pick(set, { title: 't', labels: ['docs'] }, (id) => id !== 'p0')).toBe('r1')
  })

  it('reads as words', () => {
    const [rule] = rules({
      labels: ['a', 'b', 'c'],
      repoIds: ['repo_a'],
      titleWords: ['typo'],
    }).fixed
    expect(describeFixedAgentRule(rule!, () => 'site')).toBe(
      'label a, b or c, project site, title has “typo”',
    )
  })
})

it('any choice on the task closes it to the rules', () => {
  const open = { agent: 'auto', model: 'auto', effort: 'auto' }
  expect(agentLeftOpen(open)).toBe(true)
  expect(agentLeftOpen({ ...open, agent: 'codex' })).toBe(false)
  expect(agentLeftOpen({ ...open, model: 'm' })).toBe(false)
  expect(agentLeftOpen({ ...open, effort: 'high' })).toBe(false)
  expect(agentLeftOpen({ ...open, agentProfileId: 'agp' })).toBe(false)
})

it('says which rule chose, or why none did', () => {
  expect(agentRouteText({ by: 'rule', rule: 'label docs', profile: 'cheap' })).toBe(
    'Profile cheap, by rule: label docs',
  )
  expect(agentRouteText({ by: 'default', reason: 'slow' })).toBe(
    'Default agent: the background model took too long',
  )
})
