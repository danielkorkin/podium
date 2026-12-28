/**
 * Agent rules at a task's start (POD-12): the starter's rules choose a profile only for a task
 * that sets and inherits nothing, the session records how, and a choice made meanwhile wins.
 */
import { AgentRules, asSessionId, firstAdminMemberId } from '@podium/model'
import { normalizeSettings } from '@podium/runtime'
import { expect, it, vi } from 'vitest'
import { AgentRoutingService } from './modules/agent-profiles/routing'
import { AgentProfileService } from './modules/agent-profiles/service'
import { type IssueDeps, IssueService } from './modules/issues/service'
import type { ModelCall } from './modules/issues/service/assistant'
import { issueTestPlumbing } from './modules/issues/service/test-plumbing'
import { openTestStore } from './test-support/open-test-store'
import { sessionReadPorts } from './test-support/session-facts'

async function harness(
  rules: (profileId: string) => object,
  requireRuleAgent: (at: { machineId: string | null }) => Promise<void> = async () => {},
) {
  const store = await openTestStore(':memory:')
  await store.repos.addRepo('/r', store.hostMachine!.id)
  const agentProfiles = new AgentProfileService({
    store: store.agentProfiles,
    now: () => '2026-12-28T00:00:00.000Z',
    listMachines: async () => [],
    machineNames: async () => new Map(),
    requireRunnable: async () => {},
    requireRuleAgent,
    roleOf: async () => 'admin',
  })
  const review = await agentProfiles.show('review')
  const build = await agentProfiles.show('build')
  const settingsFor = vi.fn(async () => ({ agentRules: AgentRules.parse(rules(review.id)) }))
  const spawnSession = vi.fn<IssueDeps['spawnSession']>(async () => ({
    sessionId: asSessionId('s1'),
    machine: 'm',
  }))
  const svc = await IssueService.create({
    store,
    ...sessionReadPorts(() => []),
    getSettings: async () => normalizeSettings({ sessionDefaults: { agent: 'claude-code' } }),
    spawnSession,
    readRepo: vi.fn(async () => ({ ok: true, output: '' })),
    resolveMachine: vi.fn(async () => store.hostMachine!.id),
    ...issueTestPlumbing(() => {}, { store }),
    setSessionArchived: vi.fn(),
    clearSessionOffer: vi.fn(),
    onWorktreesChanged: vi.fn(),
    now: () => '2026-12-28T00:00:00.000Z',
    agentProfiles,
    agentRouting: new AgentRoutingService({
      settingsFor,
      profiles: async () => await store.agentProfiles.list(),
      repoNames: async () => new Map(),
    }),
  })
  const task = async (fields: object = {}) =>
    await svc.crud.create(svc.reports.store.serverWriter, {
      repoPath: '/r',
      title: 'Fix the docs',
      startNow: false,
      ownerUserId: firstAdminMemberId(),
      ...fields,
    })
  const spawned = () => spawnSession.mock.calls.at(-1)?.[0]
  return { svc, task, spawned, review, build, settingsFor }
}

const byTitle = (profileId: string) => ({ fixed: [{ id: 'f', profileId, titleWords: ['docs'] }] })
const byModel = (profileId: string) => ({ described: [{ id: 'd', profileId, text: 'docs work' }] })

it('a matching rule chooses the profile and the session records the rule', async () => {
  const { svc, task, spawned, review } = await harness(byTitle)
  const issue = await task()
  await svc.gitWorkflow.start(issue.id)
  expect(spawned()).toMatchObject({
    agentProfileId: review.id,
    agentRoute: { by: 'rule', rule: 'title has “docs”', profile: 'review' },
  })
  // The task itself still names nothing: the choice belongs to the session.
  expect(await svc.reports.get(issue.id)).not.toHaveProperty('agentProfileId')
})

it('a choice on the task, on its parent or on the start wins, and no rule is read', async () => {
  const { svc, task, spawned, build, settingsFor } = await harness(byTitle)
  await svc.gitWorkflow.start((await task({ defaultAgent: 'codex' })).id)
  expect(spawned()).toMatchObject({ agentKind: 'codex' })
  expect(spawned()).not.toHaveProperty('agentRoute')
  await svc.gitWorkflow.start((await task()).id, 'codex')
  expect(spawned()).not.toHaveProperty('agentRoute')
  await svc.gitWorkflow.start((await task()).id, undefined, { agentProfile: 'build' })
  expect(spawned()).not.toHaveProperty('agentRoute')
  const parent = await task({ agentProfile: 'build' })
  await svc.gitWorkflow.start((await task({ parentId: parent.id })).id)
  expect(spawned()).toMatchObject({ agentProfileId: build.id })
  expect(spawned()).not.toHaveProperty('agentRoute')
  expect(settingsFor).not.toHaveBeenCalled()
})

it('an agent picked while the model is asked wins over its answer', async () => {
  const { svc, task, spawned } = await harness(byModel)
  const issue = await task()
  const modelCall = (async () => {
    await svc.crud.update(svc.reports.store.serverWriter, issue.id, { defaultAgent: 'codex' })
    return { text: '{"rule":"d","sure":true}' }
  }) as unknown as ModelCall
  await svc.gitWorkflow.start(issue.id, undefined, { rules: { modelCall } })
  expect(spawned()).toMatchObject({ agentKind: 'codex' })
  expect(spawned()).not.toHaveProperty('agentRoute')
})

it('a model that cannot answer leaves the default agent, and the session says why', async () => {
  const { svc, task, spawned } = await harness(byModel)
  await svc.gitWorkflow.start((await task()).id)
  expect(spawned()).toMatchObject({ agentRoute: { by: 'default', reason: 'not-configured' } })
  expect(spawned()).not.toHaveProperty('agentProfileId')
})

it('a session added to a started task follows the rules too', async () => {
  const { svc, task, spawned, review } = await harness(byTitle)
  const issue = await task()
  await svc.gitWorkflow.start(issue.id)
  await svc.gitWorkflow.addSession(issue.id)
  expect(spawned()).toMatchObject({ agentProfileId: review.id, agentRoute: { by: 'rule' } })
})

it('a rule whose agent cannot run where the task starts leaves the default agent', async () => {
  const asked: (string | null)[] = []
  const { svc, task, spawned } = await harness(byTitle, async ({ machineId }) => {
    asked.push(machineId)
    throw new Error('signed out')
  })
  await svc.gitWorkflow.start((await task()).id)
  expect(spawned()).toMatchObject({
    agentKind: 'claude-code',
    agentRoute: { by: 'default', reason: 'cannot-run', profile: 'review' },
  })
  expect(spawned()).not.toHaveProperty('agentProfileId')
  expect(asked.length).toBeGreaterThan(0)
  expect(asked).not.toContain(null)
})

it('a start cancelled while its agent is chosen starts nothing', async () => {
  const { svc, task, spawned } = await harness(byModel)
  const issue = await task()
  const cancel = new AbortController()
  const modelCall = (async () => {
    cancel.abort()
    return await new Promise(() => {})
  }) as unknown as ModelCall
  await expect(
    svc.gitWorkflow.start(issue.id, undefined, { rules: { modelCall, signal: cancel.signal } }),
  ).rejects.toThrow('cancelled')
  expect(spawned()).toBeUndefined()
  expect((await svc.reports.get(issue.id))?.worktreePath ?? null).toBeNull()
})
