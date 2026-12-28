import type { PodiumSettings } from '@podium/runtime'
import { normalizeSettings } from '@podium/runtime'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentRulesSettings } from './agent-rules'
import { SettingsControlsContext } from './shared'

vi.mock('@/app/store-worklist-pool', () => ({ useWorklistPool: () => ({}) }))
vi.mock('@podium/client-graph/react', () => ({
  useOpeningView: () => ({ loaded: true, rows: [{ repoId: 'repo_site', name: 'website' }] }),
}))
vi.mock('@podium/client-graph/workflow-views', () => ({
  agentProfileModels: () => [
    { id: 'cheap', name: 'Cheap' },
    { id: 'strong', name: 'Strong' },
  ],
}))
const frame = vi.hoisted(() => ({ open: (_content: unknown) => {} }))
vi.mock('../settings-frame', () => ({
  useSettingsFrame: () => ({
    openTakeover: (flow: { content: ReactNode }) => frame.open(flow.content),
    closeTakeover: () => frame.open(null),
  }),
}))
const tryRules = vi.hoisted(() => vi.fn())
vi.mock('../stable-access', () => ({
  useSettingsTrpc: () => ({ agentProfiles: { tryRules: { query: tryRules } } }),
}))
afterEach(() => {
  cleanup()
  tryRules.mockReset()
})

let saved: PodiumSettings
function Page({ rules }: { rules: object }) {
  const [settings, setSettings] = useState(() => normalizeSettings({ agentRules: rules }))
  const [flow, setFlow] = useState<ReactNode>(null)
  frame.open = (content) => setFlow(content as ReactNode)
  saved = settings
  return (
    <SettingsControlsContext.Provider
      value={{ settings, permitted: { 'records.userPreferences.edit': true } }}
    >
      {flow ?? (
        <AgentRulesSettings
          settings={settings}
          patch={(patch) => setSettings({ ...settings, ...patch })}
        />
      )}
    </SettingsControlsContext.Provider>
  )
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } })
const choose = (name: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: 'Start with' }))
  const option = screen.getByRole('option', { name })
  fireEvent.pointerDown(option)
  fireEvent.pointerUp(option)
  fireEvent.click(option)
}

it('adds a fixed rule from labels, title words and a project', () => {
  render(<Page rules={{}} />)
  fireEvent.click(screen.getAllByRole('button', { name: 'Add rule' })[0]!)
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
  expect(screen.getByRole('alert').textContent).toBe('Choose an agent profile.')
  choose('Cheap')
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
  expect(screen.getByRole('alert').textContent).toMatch(/Say which tasks/)
  type('Labels', 'docs, copy, docs')
  type('Title words', ' typo ')
  fireEvent.click(screen.getByText('website'))
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
  expect(saved.agentRules.fixed).toEqual([
    {
      id: expect.any(String),
      profileId: 'cheap',
      labels: ['docs', 'copy'],
      types: [],
      repoIds: ['repo_site'],
      titleWords: ['typo'],
    },
  ])
  expect(screen.getByText('Label docs or copy, project website, title has “typo”')).toBeTruthy()
  expect(screen.getByText('Starts with Cheap')).toBeTruthy()
})

it('reorders, edits and removes rules, and says when a profile is gone', () => {
  render(
    <Page
      rules={{
        described: [
          { id: 'a', profileId: 'cheap', text: 'small copy changes' },
          { id: 'b', profileId: 'gone', text: 'database work' },
        ],
      }}
    />,
  )
  expect(screen.getByText(/agent profile no longer exists/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Move up: database work' }))
  expect(saved.agentRules.described.map((rule) => rule.id)).toEqual(['b', 'a'])
  fireEvent.click(screen.getByRole('button', { name: 'Edit: database work' }))
  choose('Strong')
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(saved.agentRules.described[0]).toMatchObject({ id: 'b', profileId: 'strong' })
  fireEvent.click(screen.getByRole('button', { name: 'Edit: small copy changes' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
  expect(saved.agentRules.described.map((rule) => rule.id)).toEqual(['b'])
})

it('tests a task against the rules, and an edit takes the answer away', async () => {
  tryRules.mockResolvedValueOnce({ by: 'rule', rule: 'label docs', profile: 'Cheap' })
  render(<Page rules={{ fixed: [{ id: 'f', profileId: 'cheap', labels: ['docs'] }] }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Test a task' }))
  fireEvent.click(screen.getByRole('button', { name: 'Test' }))
  expect(screen.getByText('Give the task a title.')).toBeTruthy()
  expect(tryRules).not.toHaveBeenCalled()
  type('Title', 'Fix the guide')
  type('Labels', 'docs, copy')
  fireEvent.click(screen.getByRole('button', { name: 'Test' }))
  expect(await screen.findByText('Profile Cheap, by rule: label docs')).toBeTruthy()
  expect(tryRules.mock.calls[0]![0]).toEqual({
    title: 'Fix the guide',
    text: '',
    labels: ['docs', 'copy'],
    type: 'task',
  })
  type('Title', 'Fix the guide again')
  expect(screen.queryByText(/Profile Cheap/)).toBeNull()

  tryRules.mockRejectedValueOnce(new Error('The server is not reachable.'))
  fireEvent.click(screen.getByRole('button', { name: 'Test' }))
  expect(await screen.findByText('The server is not reachable.')).toBeTruthy()
})

it('an answer to a task that changed meanwhile is dropped', async () => {
  let answer = (_route: object) => {}
  tryRules.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  render(<Page rules={{ described: [{ id: 'd', profileId: 'cheap', text: 'copy' }] }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Test a task' }))
  type('Title', 'One')
  fireEvent.click(screen.getByRole('button', { name: 'Test' }))
  expect(screen.getByText('Checking your rules…')).toBeTruthy()
  type('Title', 'Two')
  expect(tryRules.mock.calls.at(-1)![1].signal.aborted).toBe(true)
  await act(async () => answer({ by: 'model', rule: 'copy', profile: 'Cheap' }))
  expect(screen.queryByText(/Profile Cheap/)).toBeNull()
  expect(screen.queryByText('Checking your rules…')).toBeNull()
})

it('offers no test without rules', () => {
  render(<Page rules={{}} />)
  expect(screen.queryByRole('button', { name: 'Test a task' })).toBeNull()
})
