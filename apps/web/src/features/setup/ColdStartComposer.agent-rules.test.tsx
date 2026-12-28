import { modelCatalogFixture } from '@/test-support/model-catalog-mock'
import '@/test-support/mock-core-store-handle'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY, NEW_TASK_SENT_KEY } from '@podium/client-core/ui-state'
// @vitest-environment happy-dom
/** MY AGENT RULES AND THE NEW TASK BOX (POD-59): they choose only while nothing was picked. */
import type { AgentRulePreview } from '@podium/client-graph/agent-rule-preview'
import { asIssueId, asMachineId, asSessionId } from '@podium/model'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ColdStartComposer } from './ColdStartComposer'

const machineId = asMachineId('machine-a')
const rules = vi.hoisted(() => ({
  preview: undefined as AgentRulePreview | undefined,
  asked: vi.fn(),
}))
vi.mock('@/features/issues/use-agent-rule-preview', () => ({
  usePromptRulePreview: (prompt: string, repoId: string | undefined) => {
    rules.asked(prompt, repoId)
    return prompt.trim() ? rules.preview : undefined
  },
}))
const values = new Map<string, string>()
const listeners = new Set<(keys: ReadonlySet<string>) => void>()
const store = {
  repos: [{ path: '/p', repoId: 'repo_1', kind: 'repository' as const, worktrees: [], machineId }],
  sessions: [],
  machines: [
    {
      id: machineId,
      name: 'Studio',
      hostname: 'studio',
      online: true,
      serviceAssignment: { server: false, agentExecution: true },
      availability: { epoch: 'boot', server: false, daemon: true, supervisor: true },
      lastSeenAt: new Date(0).toISOString(),
      inventory: {
        os: 'linux' as const,
        arch: 'x64' as const,
        tools: [],
        agents: ['claude-code', 'codex'].map((kind) => ({
          kind,
          installed: true,
          login: { state: 'in' as const },
        })),
      },
    },
  ],
  uiState: {
    get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string | null) => {
      if (value === null) values.delete(key)
      else values.set(key, value)
      for (const listener of listeners) listener(new Set([key]))
    },
    subscribe: (listener: (keys: ReadonlySet<string>) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  },
  spawnDraftAgent: vi.fn((_input: unknown) => ({
    sessionId: asSessionId('new'),
    issueId: asIssueId('new'),
    settled: Promise.resolve(true),
  })),
  spawnIssueAgent: vi.fn(),
  focusIssueSession: vi.fn(async () => null),
  setSelectedIssueId: vi.fn(),
  setSelectedWorktree: vi.fn(),
  setPane: vi.fn(),
  setPanelMode: vi.fn(),
  setView: vi.fn(),
  trpc: {
    settings: {
      get: {
        query: vi.fn(async () => ({ roles: { coding: { accountId: 'native:claude-code' } } })),
      },
    },
    issues: { create: { mutate: vi.fn() }, start: { mutate: vi.fn() } },
    sessions: { uploadImage: { mutate: vi.fn() } },
  },
}
vi.mock('@/app/store', () => ({
  readFixture: (select: (state: typeof store) => unknown) => select(store),
}))

beforeEach(() => {
  rules.preview = { by: 'written' }
  modelCatalogFixture.current = {
    'claude-code': [{ value: 'opus', label: 'Opus', efforts: ['low', 'high'] }],
    codex: [],
  }
})
afterEach(() => {
  cleanup()
  values.clear()
  listeners.clear()
  vi.clearAllMocks()
  modelCatalogFixture.current = {}
})

const write = (text: string) =>
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } })
const note = () => screen.queryByTestId('cold-start-rules')?.textContent
async function launch() {
  const button = await screen.findByTestId('cold-start-launch')
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(button)
  return store.spawnDraftAgent.mock.calls[0]![0]
}

it('leaves the choice to my rules, and still sends what it shows', async () => {
  // The box fills in the agent and brings back the last model by itself: neither is a pick.
  values.set(
    FIRST_TASK_ACTIVATION_DRAFT_KEY,
    JSON.stringify({ repoPath: '/p', machineId, agent: 'claude-code', model: 'opus' }),
  )
  render(<ColdStartComposer first={false} />)
  expect(note()).toBeUndefined()
  write('Fix the docs')
  expect(rules.asked).toHaveBeenLastCalledWith('Fix the docs', 'repo_1')
  expect(note()).toContain('Your written rules may pick another agent')
  expect(await launch()).toMatchObject({
    agentByRules: true,
    agentKind: 'claude-code',
    model: 'opus',
  })
})

it.each([
  ['with', true],
  ['without', false],
])('empties the box once started, and keeps what it sent (%s rules)', async (_, byRules) => {
  if (!byRules) rules.preview = undefined
  render(<ColdStartComposer first={false} />)
  write('Fix the docs')
  await launch()
  await waitFor(() =>
    expect(values.get(FIRST_TASK_ACTIVATION_DRAFT_KEY) ?? '').not.toContain('Fix the docs'),
  )
  expect(values.get(NEW_TASK_SENT_KEY)).toContain('Fix the docs')
})

it('names the rule that will choose', () => {
  rules.preview = { by: 'rule', rule: 'title has “docs”', profile: 'Cheap' }
  render(<ColdStartComposer first={false} />)
  write('Fix the docs')
  expect(note()).toContain('Your rule picks the profile Cheap for this task: title has “docs”.')
})

it('a picked agent wins, and my rules can be brought back', async () => {
  render(<ColdStartComposer first={false} />)
  write('Fix the docs')
  fireEvent.click(screen.getByRole('button', { name: 'Agent' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Codex' }))
  await waitFor(() => expect(note()).toContain('Your agent choice rules are skipped'))
  fireEvent.click(screen.getByRole('button', { name: 'Use my rules' }))
  expect(note()).toContain('may pick another agent')
  expect(await launch()).toMatchObject({ agentByRules: true, agentKind: 'codex' })
})

it('a picked model keeps the agent it belongs to', async () => {
  render(<ColdStartComposer first={false} />)
  write('Fix the docs')
  fireEvent.click(screen.getByRole('button', { name: 'Model' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Opus' }))
  await waitFor(() => expect(note()).toContain('Your agent choice rules are skipped'))
  expect(await launch()).not.toHaveProperty('agentByRules')
})

it('asks for no rules when none could choose, or nothing was written', async () => {
  rules.preview = undefined
  render(<ColdStartComposer first={false} />)
  write('Fix the docs')
  expect(note()).toBeUndefined()
  expect(await launch()).not.toHaveProperty('agentByRules')
})
