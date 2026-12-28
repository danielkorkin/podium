import { AgentRules, asUserId } from '@podium/model'
import { describe, expect, it, vi } from 'vitest'
import { InferenceNotConfigured } from '../inference/complete'
import { AgentRoutingService, type RouteModelCall, readRouteAnswer } from './routing'

const userId = asUserId('usr_a')
const task = { title: 'Fix the guide', labels: ['docs'], description: 'A typo', brief: null }
const written = [
  { id: 'd1', profileId: 'gone', text: 'anything' },
  { id: 'd2', profileId: 'cheap', text: 'small copy changes' },
  { id: 'd3', profileId: 'strong', text: 'database work' },
]

function service(rules: object, extra: { timeoutMs?: number } = {}) {
  return new AgentRoutingService({
    settingsFor: async () => ({ agentRules: AgentRules.parse(rules) }),
    profiles: async () => [
      { id: 'cheap', name: 'Cheap' },
      { id: 'strong', name: 'Strong' },
    ],
    repoNames: async () => new Map([['repo_a', 'site']]),
    ...extra,
  })
}
const says = (text: string) =>
  vi.fn<RouteModelCall>(async () => ({ text }) as Awaited<ReturnType<RouteModelCall>>)

describe('AgentRoutingService', () => {
  it('a fixed rule decides without asking the model', async () => {
    const modelCall = says('{"rule":1,"sure":true}')
    const fixed = [{ id: 'f', profileId: 'strong', labels: ['docs'] }]
    expect(await service({ fixed, described: written }).route({ task, userId, modelCall })).toEqual(
      { profileId: 'strong', route: { by: 'rule', rule: 'label docs', profile: 'Strong' } },
    )
    expect(modelCall).not.toHaveBeenCalled()
  })

  it('asks the person’s background model about the written rules whose profile exists', async () => {
    const modelCall = says('Sure: {"rule": 1, "sure": true}')
    expect(await service({ described: written }).route({ task, userId, modelCall })).toEqual({
      profileId: 'cheap',
      route: { by: 'model', rule: 'small copy changes', profile: 'Cheap' },
    })
    const asked = modelCall.mock.calls[0]![0]
    expect(asked).toMatchObject({ role: 'background', actingUserId: userId })
    expect(asked.messages[1]!.content).not.toContain('anything')
  })

  it.each([
    ['unsure', async () => ({ text: '{"rule":1,"sure":false}' })],
    ['no-match', async () => ({ text: '{"rule":0,"sure":true}' })],
    ['failed', async () => Promise.reject(new Error('503'))],
    ['not-configured', async () => Promise.reject(new InferenceNotConfigured('no key'))],
    ['slow', () => new Promise(() => {})],
  ] as const)('falls back to the default: %s', async (reason, call) => {
    const routed = await service({ described: written }, { timeoutMs: 5 }).route({
      task,
      userId,
      modelCall: call as unknown as RouteModelCall,
    })
    expect(routed).toEqual({ route: { by: 'default', reason } })
  })

  it('says nothing for a person without rules, and never throws', async () => {
    expect(await service({}).route({ task, userId })).toBeUndefined()
    const broken = new AgentRoutingService({
      settingsFor: async () => Promise.reject(new Error('db')),
      profiles: async () => [],
      repoNames: async () => new Map(),
    })
    expect(await broken.route({ task, userId })).toBeUndefined()
  })
})

it('an answer that is no known rule is not sure', () => {
  const rules = written.slice(1)
  for (const text of ['', 'the first', '{"rule":9,"sure":true}', '{"rule":"1","sure":true}'])
    expect(readRouteAnswer(text, rules)).toBe('unsure')
})
