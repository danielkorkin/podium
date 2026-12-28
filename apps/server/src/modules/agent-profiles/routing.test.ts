import { AgentRules, asUserId } from '@podium/model'
import { describe, expect, it, vi } from 'vitest'
import { InferenceNotConfigured } from '../inference/complete'
import {
  AgentRoutingService,
  type RouteModelCall,
  readRouteAnswer,
  routeMessages,
  StartCancelled,
} from './routing'

const userId = asUserId('usr_a')
const task = { title: 'Fix the guide', labels: ['docs'], description: 'A typo', brief: null }
const written = [
  { id: 'd2', profileId: 'cheap', text: 'small copy changes' },
  { id: 'd3', profileId: 'strong', text: 'database work' },
  { id: 'd4', profileId: 'gone', text: 'anything else' },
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
    const modelCall = says('{"rule":"d2","sure":true}')
    const fixed = [{ id: 'f', profileId: 'strong', labels: ['docs'] }]
    expect(
      await service({ fixed, described: written }).route({ task, userId, ask: { modelCall } }),
    ).toEqual({ profileId: 'strong', route: { by: 'rule', rule: 'label docs', profile: 'Strong' } })
    expect(modelCall).not.toHaveBeenCalled()
  })

  it('asks the person’s background model, with bounded task text, only when no fixed rule fits', async () => {
    const modelCall = says('Sure: {"rule": "d2", "sure": true}')
    expect(
      await service({ described: written }).route({ task, userId, ask: { modelCall } }),
    ).toEqual({
      profileId: 'cheap',
      route: { by: 'model', rule: 'small copy changes', profile: 'Cheap' },
    })
    const asked = modelCall.mock.calls[0]![0]
    expect(asked).toMatchObject({ role: 'background', actingUserId: userId })
    expect(asked.messages[1]!.content).toContain('{"id":"d2","rule":"small copy changes"}')
  })

  it.each([
    ['unsure', async () => ({ text: '{"rule":"d2","sure":false}' })],
    ['no-match', async () => ({ text: '{"rule":null,"sure":true}' })],
    ['failed', async () => Promise.reject(new Error('503'))],
    ['not-configured', async () => Promise.reject(new InferenceNotConfigured('no key'))],
    ['slow', () => new Promise(() => {})],
  ] as const)('falls back to the default: %s', async (reason, call) => {
    const routed = await service({ described: written }, { timeoutMs: 5 }).route({
      task,
      userId,
      ask: { modelCall: call as unknown as RouteModelCall },
    })
    expect(routed).toEqual({ route: { by: 'default', reason } })
  })

  it('a rule whose profile is gone leaves the default and says which rule', async () => {
    const fixed = [{ id: 'f', profileId: 'gone', labels: ['docs'] }]
    expect(await service({ fixed }).route({ task, userId })).toEqual({
      route: { by: 'default', reason: 'profile-gone', rule: 'label docs' },
    })
    const modelCall = says('{"rule":"d4","sure":true}')
    expect(
      await service({ described: written }).route({ task, userId, ask: { modelCall } }),
    ).toEqual({ route: { by: 'default', reason: 'profile-gone', rule: 'anything else' } })
  })

  it('with only fixed rules no model is asked, and no match is recorded', async () => {
    const modelCall = says('')
    const fixed = [{ id: 'f', profileId: 'cheap', labels: ['other'] }]
    expect(await service({ fixed }).route({ task, userId, ask: { modelCall } })).toEqual({
      route: { by: 'default', reason: 'no-match' },
    })
    expect(modelCall).not.toHaveBeenCalled()
  })

  it('shows the comparison, and a cancel during it stops the start', async () => {
    const cancel = new AbortController()
    const shown: boolean[] = []
    const asking = service({ described: written }).route({
      task,
      userId,
      ask: {
        modelCall: () => {
          cancel.abort()
          return new Promise(() => {})
        },
        choosing: async (on) => void shown.push(on),
        signal: cancel.signal,
      },
    })
    await expect(asking).rejects.toBeInstanceOf(StartCancelled)
    expect(shown).toEqual([true, false])
  })

  it('bounds what others wrote before the model reads it', () => {
    const long = 'x'.repeat(100_000)
    const messages = routeMessages(written, {
      title: long,
      labels: Array.from({ length: 500 }, () => long),
      description: long,
      brief: long,
    })
    expect(JSON.stringify(messages).length).toBeLessThan(12_000)
  })

  it('says nothing for a person without rules, and never throws', async () => {
    expect(await service({}).route({ task, userId })).toBeUndefined()
    const broken = new AgentRoutingService({
      settingsFor: async () => Promise.reject(new Error('db')),
      profiles: async () => [],
      repoNames: async () => new Map(),
    })
    expect(await broken.route({ task, userId })).toEqual({
      route: { by: 'default', reason: 'unreadable' },
    })
  })
})

it('an answer that is no known rule is not sure', () => {
  const rules = written
  for (const text of ['', 'the first', '{"rule":1,"sure":true}', '{"rule":"d9","sure":true}'])
    expect(readRouteAnswer(text, rules)).toBe('unsure')
})
