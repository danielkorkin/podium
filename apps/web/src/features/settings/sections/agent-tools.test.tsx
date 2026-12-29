import { headerEntities } from '@podium/client-graph/header-entities'
import { seedFixtureMachines } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import {
  AgentToolsPolicy,
  asMachineId,
  asRepoId,
  SkillPreferences,
  type SkillProfile,
} from '@podium/model/browser'
import type { PodiumSettings } from '@podium/runtime'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ReactNode, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentToolsFor } from './agent-tools'
import { SettingsControlsContext } from './shared'

const h = vi.hoisted(() => ({
  ask: vi.fn(),
  machines: [] as unknown[],
  openTakeover: vi.fn(),
  closeTakeover: vi.fn(),
}))
vi.mock('@/app/store-worklist-pool', () => ({ useWorklistPool: () => null }))
vi.mock('../readers', () => ({ useSettingsMachines: () => h.machines }))
const trpc = { machineQueries: { ask: { query: h.ask } } }
vi.mock('../stable-access', () => ({ useSettingsTrpc: () => trpc }))
vi.mock('../settings-frame', () => ({
  useSettingsFrame: () => ({ openTakeover: h.openTakeover, closeTakeover: h.closeTakeover }),
}))

const machine = asMachineId('m-1')
const repoId = asRepoId('repo-1')
const DOCS = {
  id: 'one',
  name: 'docs',
  transport: {
    type: 'http',
    url: 'https://mcp.example.test/',
    headers: [{ name: 'x-api-key', secret: true }],
  },
}
const answer = (over: object = {}) => ({
  ok: true,
  answer: {
    harnesses: [
      {
        harness: 'claude-code',
        mcpSwitch: 'off',
        pluginSwitch: 'off',
        tools: [
          { kind: 'mcp', name: 'browser', scope: 'global', transport: 'stdio', enabled: true },
          { kind: 'plugin', name: 'old@m', scope: 'global', enabled: false },
        ],
      },
      {
        harness: 'antigravity',
        mcpSwitch: 'none',
        pluginSwitch: 'none',
        tools: [{ kind: 'mcp', name: 'maps', scope: 'global', enabled: true }],
        ...over,
      },
    ],
  },
})

const patch = vi.fn()
const setSecret = vi.fn(async (_key: string, _value: string) => {})
const clearSecret = vi.fn(async (_key: string) => {})

beforeEach(() => {
  h.machines = [{ id: machine, name: 'Studio', online: true }]
  h.ask.mockResolvedValue(answer())
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount(
  policy: object,
  { project = false, admin = true, saved = false }: Record<string, boolean> = {},
  profiles: SkillProfile[] = [],
) {
  const settings = {
    agentTools: AgentToolsPolicy.parse(policy),
    skills: SkillPreferences.parse({ profiles, defaultProfileId: profiles[0]?.id ?? '' }),
  } as PodiumSettings
  const pool = new MobxPool({ selectedIssueId: null, coarseNow: 0 })
  headerEntities(pool).apply(seedFixtureMachines(pool, [{ id: machine, online: true }] as never))
  const row = { repoId, name: 'Site', checkouts: [{ machineId: machine, path: '/src/site' }] }
  function Harness() {
    const [flow, setFlow] = useState<ReactNode>(null)
    h.openTakeover.mockImplementation(({ content }) => setFlow(content))
    h.closeTakeover.mockImplementation(() => setFlow(null))
    return (
      <SettingsControlsContext.Provider
        value={{
          settings,
          permitted: {
            'records.instancePreferences.edit': admin,
            'records.userPreferences.edit': true,
          },
        }}
      >
        <div hidden={flow !== null}>
          <AgentToolsFor
            {...{ settings, patch, setSecret, clearSecret }}
            secrets={{
              status: 'available',
              rows: saved ? [{ key: 'agentTools.one.x-api-key', present: true } as never] : [],
            }}
            project={project ? (row as never) : undefined}
          />
        </div>
        {flow}
      </SettingsControlsContext.Provider>
    )
  }
  render(<Harness />)
}
const written = () => patch.mock.lastCall?.[0].agentTools as AgentToolsPolicy
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: 'input, textarea' }), {
    target: { value },
  })

it('turns an agent’s own server off everywhere, and says what cannot be switched', async () => {
  mount({})
  fireEvent.click(await screen.findByRole('switch', { name: 'browser' }))
  await waitFor(() =>
    expect(written().switches).toEqual([
      { harness: 'claude-code', kind: 'mcp', name: 'browser', enabled: false },
    ]),
  )
  expect(screen.queryByRole('switch', { name: 'maps' })).toBeNull()
  expect(screen.queryByRole('switch', { name: 'old@m' })).toBeNull()
  expect(screen.getByText('Off in its config')).toBeTruthy()
  expect(screen.getByText(/cannot turn off this agent’s own MCP servers/)).toBeTruthy()
  expect(h.ask.mock.lastCall?.[0]).toMatchObject({ machineId: machine, request: {} })
})

it('a project reads its own checkout and offers its own answer for each server', async () => {
  mount({ servers: [DOCS] }, { project: true, saved: true })
  await screen.findByRole('combobox', { name: 'browser' })
  expect(h.ask.mock.lastCall?.[0].request).toEqual({ cwd: '/src/site' })
  expect(screen.getByRole('combobox', { name: 'docs' }).textContent).toContain(
    'Same as every project',
  )
  expect(screen.queryByRole('button', { name: 'Add server' })).toBeNull()
})

it('in a project, says what my profile does and lets me pick another', async () => {
  const none = { servers: [], mcp: [], plugins: [] }
  mount({ servers: [DOCS] }, { project: true, saved: true }, [
    { id: 'web', name: 'Web', skills: [], tools: { ...none, mcp: ['browser'] } },
    { id: 'plain', name: 'Plain', skills: [] },
  ])
  const text = (name: string) => screen.getByRole('combobox', { name }).textContent
  await screen.findByRole('combobox', { name: 'browser' })
  expect(text('Your profile here')).toContain('Web')
  expect(text('docs')).toContain('Follow the profile')
  expect(text('browser')).toContain('Follow the profile')
  fireEvent.click(screen.getByRole('combobox', { name: 'Your profile here' }))
  const plain = await screen.findByRole('option', { name: /Plain/ })
  fireEvent.pointerDown(plain, { pointerType: 'mouse', button: 0 })
  fireEvent.click(plain)
  await waitFor(() =>
    expect(patch.mock.lastCall?.[0].skills.projects).toEqual([
      { repoId, profileId: 'plain', rules: [] },
    ]),
  )
})

it('a switch for something this machine does not have can still be undone', async () => {
  mount({ switches: [{ harness: 'claude-code', kind: 'plugin', name: 'gone@m', enabled: false }] })
  fireEvent.click(await screen.findByRole('switch', { name: 'gone@m' }))
  await waitFor(() => expect(written().switches).toEqual([]))
})

it('adds a server: its secret goes to the vault first and never into the settings', async () => {
  mount({})
  fireEvent.click(screen.getByRole('button', { name: 'Add server' }))
  type('Name', 'files')
  type('Command', 'npx')
  type('Arguments', '-y\nfiles-mcp')
  fireEvent.click(screen.getByRole('switch', { name: 'Start with every session' }))
  fireEvent.click(screen.getByRole('button', { name: 'Add variable' }))
  type('Name of variable 1', 'FILES_TOKEN')
  const add = screen.getAllByRole('button', { name: 'Add server' }).at(-1) as HTMLElement
  fireEvent.click(add)
  expect((await screen.findByRole('alert')).textContent).toBe('Enter a value for FILES_TOKEN.')
  type('Value of variable 1', 'a-secret')
  setSecret.mockRejectedValueOnce(new Error('The vault is locked.'))
  fireEvent.click(add)
  expect(await screen.findByText('The vault is locked.')).toBeTruthy()
  expect(patch).not.toHaveBeenCalled()
  await waitFor(() => expect(add.hasAttribute('disabled')).toBe(false))
  fireEvent.click(add)
  await waitFor(() => expect(patch).toHaveBeenCalled())
  const [server] = written().servers
  expect(server).toMatchObject({
    name: 'files',
    transport: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'files-mcp'],
      env: [{ name: 'FILES_TOKEN', value: '', secret: true }],
      startWithSession: true,
    },
  })
  expect(server?.harnesses).toBeUndefined()
  expect(setSecret).toHaveBeenLastCalledWith(`agentTools.${server?.id}.FILES_TOKEN`, 'a-secret')
  expect(JSON.stringify(patch.mock.calls)).not.toContain('a-secret')
})

it('removing a server drops its project answers and deletes its secret', async () => {
  mount(
    { servers: [DOCS], projects: [{ serverId: 'one', repoId, enabled: false }] },
    { saved: true },
  )
  fireEvent.click(screen.getByRole('button', { name: 'Edit docs' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove server' }))
  await waitFor(() => expect(clearSecret).toHaveBeenCalledWith('agentTools.one.x-api-key'))
  expect(written()).toMatchObject({ servers: [], projects: [] })
})

it('a server with no saved secret says agents start without it; a member only looks', async () => {
  mount({ servers: [DOCS] }, { admin: false })
  expect(screen.getByText(/no saved value for x-api-key/)).toBeTruthy()
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Edit docs' })).toBeNull()
  await screen.findByText('browser')
})

it('an unreachable machine shows the reason and can be asked again', async () => {
  h.ask.mockResolvedValueOnce({ ok: false, reason: 'machine-offline', message: 'offline' })
  mount({})
  expect(await screen.findByText(/Studio is offline/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('browser')).toBeTruthy()
})

it('a command server that starts on first use can be set to start with every session', async () => {
  const claude = answer()
  Object.assign(claude.answer.harnesses[0]?.tools[0] ?? {}, { onFirstUse: true })
  h.ask.mockResolvedValue(claude)
  mount({ startWithSession: [{ harness: 'codex', name: 'browser' }] })
  const row = await screen.findByRole('switch', { name: 'Start browser with every session' })
  expect(row.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(row)
  await waitFor(() => expect(patch).toHaveBeenCalled())
  expect(patch.mock.calls[0]?.[0].agentTools.startWithSession).toEqual([
    { harness: 'codex', name: 'browser' },
    { harness: 'claude-code', name: 'browser' },
  ])
  expect(screen.queryByRole('switch', { name: /Start maps/ })).toBeNull()
})
