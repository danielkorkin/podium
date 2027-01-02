import { modelCatalogFixture } from '@/test-support/model-catalog-mock'
import '@/test-support/mock-core-store-handle'
// @vitest-environment happy-dom
import { FIRST_TASK_ACTIVATION_DRAFT_KEY } from '@podium/client-core/ui-state'
import { asIssueId, asMachineId, asSessionId, splitMessageContext } from '@podium/model'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promptBox, promptText, promptView, typePrompt } from '@/test-support/prompt-field'
import { ColdStartComposer } from './ColdStartComposer'

const running = vi.hoisted(() => ({ sessions: [] as object[] }))
vi.mock('@/features/chat/use-chat-context', () => ({ useChatMentions: () => [] }))
vi.mock('@/app/command-launch-readers', () => ({ readSessions: () => running.sessions }))
const SOL_MAX = '[GPT-6.1 Sol · max](mention:model/codex/gpt-6.1-sol/max)'
const SOL = '[GPT-6.1 Sol](mention:model/codex/gpt-6.1-sol)'
const OPUS = '[Opus 5.5 · high](mention:model/claude-code/claude-opus-5-5/high)'

const machineId = asMachineId('m')
const values = new Map<string, string>()
const listeners = new Set<(keys: ReadonlySet<string>) => void>()
const create = vi.fn(async (_input: Record<string, unknown>) => ({ id: 'saved' }))
const store = {
  repos: [
    {
      path: '/p',
      repoId: 'repo_1',
      kind: 'repository' as const,
      branch: 'main',
      worktrees: [{ path: '/p/.wt/topic', branch: 'feat/topic' }],
      machineId,
    },
  ],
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
  spawnDraftAgent: vi.fn((_input: Record<string, unknown>) => ({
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
  setOpenIssueId: vi.fn(),
  trpc: {
    settings: {
      get: {
        query: vi.fn(async () => ({ roles: { coding: { accountId: 'native:claude-code' } } })),
      },
    },
    issues: { create: { mutate: create }, start: { mutate: vi.fn() } },
    sessions: { uploadImage: { mutate: vi.fn() } },
  },
}
vi.mock('@/app/store', () => ({
  readFixture: (select: (state: typeof store) => unknown) => select(store),
}))

beforeEach(() => {
  modelCatalogFixture.current = {
    'claude-code': [
      { value: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['low', 'high', 'max'] },
      { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: ['low', 'high'] },
    ],
    codex: [{ value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', efforts: ['high', 'max'] }],
  }
  render(<ColdStartComposer first={false} />)
})
afterEach(() => {
  cleanup()
  values.clear()
  vi.clearAllMocks()
  running.sessions = []
  modelCatalogFixture.current = {}
})

const draft = () => JSON.parse(values.get(FIRST_TASK_ACTIVATION_DRAFT_KEY) ?? '{}')
const menu = () => screen.queryByTestId('mention-menu')
const row = (name: RegExp) => screen.getByRole('option', { name })
const press = (key: string, init = {}) => fireEvent.keyDown(promptBox(), { key, ...init })
const chips = () =>
  [...promptBox().querySelectorAll<HTMLElement>('.mention-chip')].map((chip) => ({
    label: chip.textContent,
    applied: chip.dataset.applied === 'true',
  }))
/** Type at the caret, as keys would. */
const add = (text: string) =>
  act(() => {
    const view = promptView()
    view.dispatch({ ...view.state.replaceSelection(text), userEvent: 'input.type' })
  })
async function launched() {
  const button = screen.getByTestId('cold-start-launch') as HTMLButtonElement
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  return store.spawnDraftAgent.mock.calls[0]![0]
}

it('picks a model and its thinking by keyboard, and sets the controls', () => {
  typePrompt('Audit with @sol')
  expect(row(/GPT-6.1 Sol/)).toBeTruthy()
  press('Enter')
  expect(promptText()).toBe(`Audit with ${SOL} `)
  // The levels of the model just named are next.
  expect(menu()?.getAttribute('aria-label')).toBe('Change this mention')
  press('ArrowDown')
  press('ArrowDown')
  press('Enter')
  expect(promptText()).toBe(`Audit with ${SOL_MAX} `)
  expect(menu()).toBeNull()
  expect(chips()).toEqual([{ label: 'GPT-6.1 Sol · max', applied: true }])
  expect(draft()).toMatchObject({ agent: 'codex', model: 'gpt-6.1-sol', effort: 'max' })
  expect(screen.getByRole('button', { name: 'Agent' }).textContent).toContain('Codex')
})

it('takes the level in the same words, and keeps typing after an ignored level menu', () => {
  typePrompt('@opus 5.5 max')
  press('Enter')
  expect(draft()).toMatchObject({ agent: 'claude-code', model: 'claude-opus-5-5', effort: 'max' })
  typePrompt('@sol')
  press('Tab')
  expect(menu()).not.toBeNull()
  add('go')
  expect(menu()).toBeNull()
  expect(promptText()).toBe(`${SOL} go`)
})

it('runs with the first model named; another can take over from its chip', () => {
  typePrompt(`Draft with ${OPUS}, check with ${SOL_MAX}`)
  expect(chips().map(({ applied }) => applied)).toEqual([true, false])
  expect(draft()).toMatchObject({ agent: 'claude-code', model: 'claude-opus-5-5', effort: 'high' })

  fireEvent.mouseDown(promptBox().querySelectorAll('.mention-chip')[1]!)
  fireEvent.click(row(/Run this task with it/))
  expect(draft()).toMatchObject({ agent: 'codex', model: 'gpt-6.1-sol', effort: 'max' })
  expect(chips().map(({ applied }) => applied)).toEqual([false, true])
  // And typing on does not undo that.
  typePrompt(`${promptText()} please`)
  expect(draft().agent).toBe('codex')
})

it('removing a mention gives the controls back', () => {
  typePrompt(`Draft with ${SOL_MAX} now`)
  fireEvent.mouseDown(promptBox().querySelector('.mention-chip')!)
  fireEvent.click(row(/Remove/))
  expect(promptText()).toBe('Draft with now')
  expect(draft()).toMatchObject({ agent: 'claude-code', model: 'auto', effort: 'auto' })
})

it('sets a priority, and Backspace takes the whole chip', () => {
  typePrompt('Fix it @p0')
  press('Enter')
  expect(draft().priority).toBe(0)
  press('Backspace')
  press('Backspace')
  expect(promptText()).toBe('Fix it ')
  expect(draft().priority).toBeUndefined()
})

it('Enter takes the row for the words as typed, even before they have drawn', () => {
  typePrompt('It is @p')
  act(() => {
    const view = promptView()
    view.dispatch({ ...view.state.replaceSelection('1'), userEvent: 'input.type' })
    promptBox().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
  })
  expect(promptText()).toBe('It is [P1 priority](mention:priority/1) ')
  expect(draft().priority).toBe(1)
})

it('closes on Escape without closing the box, and stays closed for that word', () => {
  const closing = vi.fn()
  window.addEventListener('keydown', closing)
  typePrompt('Mail @opus')
  press('Escape')
  window.removeEventListener('keydown', closing)
  expect(menu()).toBeNull()
  expect(closing).not.toHaveBeenCalled()
  add(' 5')
  expect(menu()).toBeNull()
  typePrompt('someone@opus')
  expect(menu()).toBeNull()
})

it('starts on ⌘↵ with the menu closed, without adding a line', async () => {
  typePrompt('Ship it')
  await waitFor(() =>
    expect((screen.getByTestId('cold-start-launch') as HTMLButtonElement).disabled).toBe(false),
  )
  press('Enter', { ctrlKey: true })
  expect(store.spawnDraftAgent.mock.calls[0]![0].firstPrompt).toBe('Ship it')
})

it('sends the words with what they name explained in front', async () => {
  const text = `Draft with ${OPUS}, check with ${SOL_MAX} on [feat/topic](mention:branch/feat%2Ftopic)`
  typePrompt(text)
  const sent = await launched()
  expect(sent).toMatchObject({ agentKind: 'claude-code', model: 'claude-opus-5-5', effort: 'high' })
  const split = splitMessageContext(sent.firstPrompt as string)!
  expect(split.body).toBe(text)
  expect(split.context).toContain('This is what you run as')
  expect(split.context).toContain(
    'podium agent spawn --harness codex --model gpt-6.1-sol --effort max',
  )
  expect(split.context).toContain('checked out in /p/.wt/topic')
})

it('offers running agents and branches, and a saved task keeps its model', async () => {
  running.sessions = [
    {
      sessionId: 's1',
      displayRef: 'POD-7-A',
      name: 'Inbox fixer',
      title: 'x',
      agentKind: 'codex',
      status: 'live',
      createdAt: '2026-01-01',
      agentState: { phase: 'working' },
    },
  ]
  typePrompt('See @')
  expect(row(/POD-7-A/)).toBeTruthy()
  expect(row(/feat\/topic/)).toBeTruthy()
  typePrompt('See @inbox')
  press('Enter')
  expect(promptText()).toBe('See POD-7-A ')

  typePrompt(`Later with ${SOL_MAX}`)
  fireEvent.click(screen.getByTestId('cold-start-save'))
  await waitFor(() => expect(create).toHaveBeenCalled())
  expect(create.mock.calls[0]![0]).toMatchObject({
    title: 'Later with GPT-6.1 Sol · max',
    description: `Later with ${SOL_MAX}`,
    defaultAgent: 'codex',
    defaultModel: 'gpt-6.1-sol',
    defaultEffort: 'max',
  })
})
