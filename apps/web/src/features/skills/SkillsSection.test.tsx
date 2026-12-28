import { headerEntities } from '@podium/client-graph/header-entities'
import { seedFixtureMachines } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import {
  AgentToolsPolicy,
  asMachineId,
  asRepoId,
  SkillPreferences,
  type SkillRule,
} from '@podium/model/browser'
import type { PodiumSettings } from '@podium/runtime'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { observable, runInAction } from 'mobx'
import { afterEach, expect, it, vi } from 'vitest'
import { SettingsControlsContext } from '@/features/settings/sections/shared'
import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import { SkillsSection } from './SkillsSection'

const h = vi.hoisted(() => ({ pool: null as unknown, ask: vi.fn() }))
vi.mock('@/app/store-worklist-pool', () => ({ useWorklistPool: () => h.pool }))
const trpc = { machineQueries: { ask: { query: h.ask } } }
vi.mock('@/features/settings/stable-access', () => ({ useSettingsTrpc: () => trpc }))

const laptop = asMachineId('m-laptop')
const alpha = asRepoId('repo-alpha')

const saved = (rules: SkillRule[]) => ({
  skills: { projects: [{ repoId: alpha, rules }], profiles: [], defaultProfileId: '' },
})

async function mount(mayEdit = true) {
  const pool = new MobxPool({ selectedIssueId: null, coarseNow: 0 })
  pool.sources.register(['settingsCatalog'], {
    read: () => ({ machines: [laptop], repositories: [] }),
  } as never)
  pool.apply({
    type: 'update',
    rows: [{ kind: 'repo', id: alpha, value: { id: alpha, name: 'alpha', path: '/a' } as never }],
  })
  headerEntities(pool).apply([
    ...seedFixtureMachines(pool, [{ id: laptop, name: 'laptop', online: true }] as never),
    {
      kind: 'repository' as const,
      id: 'scan0',
      value: { kind: 'repository', machineId: laptop, repoId: alpha, path: '/a', worktrees: [] },
    },
  ])
  headerEntities(pool).order('repository', ['scan0'])
  h.pool = pool
  const settings = observable(
    { skills: SkillPreferences.parse({}), agentTools: AgentToolsPolicy.parse(POLICY) },
    {},
    { deep: false },
  ) as never as PodiumSettings
  const patch = vi.fn((next: Partial<PodiumSettings>) =>
    runInAction(() => Object.assign(settings, next)),
  )
  render(
    <SettingsControlsContext.Provider
      value={{ permitted: { 'records.userPreferences.edit': mayEdit } }}
    >
      <ConfirmProvider>
        <SkillsSection settings={settings} patch={patch} />
      </ConfirmProvider>
    </SettingsControlsContext.Provider>,
  )
  await act(async () => {})
  return patch
}

const answer = {
  ok: true,
  answer: {
    agents: [
      { harness: 'claude-code', installed: true, switchable: true, pluginNamesStay: true },
      { harness: 'codex', installed: true, switchable: true },
      { harness: 'grok', installed: true, switchable: false, reason: 'Only in its own file.' },
    ],
    skills: [
      {
        name: 'review',
        description: 'Reviews a change',
        scope: 'global',
        source: 'folder',
        path: '/home/me/.claude/skills/review/SKILL.md',
        agents: ['claude-code', 'codex', 'grok'],
      },
    ],
  },
}

const POLICY = {
  servers: [
    { id: 'one', name: 'docs', transport: { type: 'http', url: 'https://mcp.example.test/' } },
    { id: 'two', name: 'files', transport: { type: 'stdio', command: 'x' }, enabled: false },
  ],
}
const own = (kind: string, name: string) => ({ kind, name, scope: 'global', enabled: true })
const toolsAnswer = (over: object = {}) => ({
  ok: true,
  answer: {
    harnesses: [
      {
        harness: 'claude-code',
        mcpSwitch: 'off',
        pluginSwitch: 'off',
        tools: [own('mcp', 'browser'), own('plugin', 'helper@m')],
        ...over,
      },
      { harness: 'cursor', mcpSwitch: 'none', pluginSwitch: 'none', tools: [own('mcp', 'maps')] },
    ],
  },
})
/** The page asks two things of a machine: its skills, and its agents' tools. */
const answering = (tools: object) =>
  h.ask.mockImplementation(async ({ kind }: { kind: string }) =>
    kind === 'harness.tools' ? tools : answer,
  )

afterEach(() => {
  cleanup()
  ;(h.pool as MobxPool | null)?.dispose()
  h.pool = null
  h.ask.mockReset()
})

it('switches a skill off for one agent and for all', async () => {
  h.ask.mockResolvedValue(answer)
  const patch = await mount()
  const row = within(screen.getByTestId('skill-row'))
  fireEvent.click(row.getByRole('button', { name: 'review for Codex' }))
  expect(patch).toHaveBeenLastCalledWith(
    saved([{ skill: 'review', harness: 'codex', enabled: false }]),
  )
  expect(row.getByRole('button', { name: 'review for Codex' }).getAttribute('aria-pressed')).toBe(
    'false',
  )
  fireEvent.click(row.getByRole('switch', { name: 'review for all agents' }))
  expect(patch).toHaveBeenLastCalledWith(saved([{ skill: 'review', enabled: false }]))
  expect(row.getByRole('switch').getAttribute('aria-checked')).toBe('false')
})

it('shows an agent that cannot leave a skill out, with the reason and no working control', async () => {
  h.ask.mockResolvedValue(answer)
  await mount()
  const grok = screen.getByRole('button', { name: /^review for Grok/ }) as HTMLButtonElement
  expect(grok.disabled).toBe(true)
  expect(screen.getByText('Only in its own file.')).toBeTruthy()
})

it('changes nothing for someone who may not edit their settings', async () => {
  h.ask.mockResolvedValue(answer)
  await mount(false)
  const codex = screen.getByRole('button', { name: 'review for Codex' }) as HTMLButtonElement
  expect(codex.disabled).toBe(true)
  expect(screen.getByRole('switch').getAttribute('aria-disabled')).toBe('true')
})

it('says why the machine did not answer and asks again', async () => {
  h.ask.mockResolvedValueOnce({ ok: false, reason: 'timeout', message: '' })
  await mount()
  expect(screen.getByRole('alert').textContent).toBe('laptop did not answer in time.')
  h.ask.mockResolvedValueOnce(answer)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByTestId('skill-row')).toBeTruthy()
})

it('switches a plugin’s skills together and says what Claude still sees', async () => {
  const [base] = answer.answer.skills
  h.ask.mockResolvedValue({
    ok: true,
    answer: {
      ...answer.answer,
      skills: ['tools:a', 'tools:b'].map((name) => ({
        ...base,
        name,
        source: 'plugin',
        plugin: 'tools',
        agents: ['claude-code'],
      })),
    },
  })
  const patch = await mount()
  expect(screen.queryByTestId('skill-row')).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: 'All skills of plugin tools' }))
  expect(patch).toHaveBeenLastCalledWith(
    saved([
      { skill: 'tools:a', enabled: false },
      { skill: 'tools:b', enabled: false },
    ]),
  )
  expect(screen.getByText(/still sees the names/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Show Plugin: tools' }))
  expect(screen.getAllByTestId('skill-row')).toHaveLength(2)
})

it('switches off a skill by its name alone, and removes the choice', async () => {
  h.ask.mockResolvedValue(answer)
  const patch = await mount()
  fireEvent.change(screen.getByRole('textbox', { name: 'Name of the skill' }), {
    target: { value: 'verify' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Switch off' }))
  expect(patch).toHaveBeenLastCalledWith(saved([{ skill: 'verify', enabled: false }]))
  expect(screen.getByText(/^Off for all agents\. Podium found no file/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove your choice for verify' }))
  expect(patch).toHaveBeenLastCalledWith(saved([]))
})

it('makes a profile, puts a skill in it, and asks before deleting it', async () => {
  answering(toolsAnswer())
  const patch = await mount()
  const latest = () => patch.mock.lastCall?.[0].skills as SkillPreferences
  fireEvent.click(screen.getByRole('tab', { name: 'Profiles and defaults' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new profile' }), {
    target: { value: 'Reviews' },
  })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New profile' })))
  fireEvent.click(await screen.findByRole('switch', { name: 'review in the profile' }))
  expect(latest().profiles).toMatchObject([{ name: 'Reviews', skills: ['review'] }])
  expect(latest().projects).toEqual([])
  expect(screen.getByTestId('skill-profile').textContent).toContain('1 skill, used by 0 projects')

  fireEvent.click(screen.getByRole('button', { name: 'Delete Reviews' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(latest().profiles).toHaveLength(1)
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' })))
  expect(latest().profiles).toEqual([])
})

it('shows a found skill before it can be added, and asks before it replaces one', async () => {
  h.ask.mockImplementation(async ({ kind }: { kind: string }) =>
    kind === 'skills.search'
      ? {
          ok: true,
          answer: {
            skills: [
              {
                name: 'draw',
                publisher: 'acme/tools',
                page: 'https://skills.sh/a',
                source: 'acme/tools@draw',
                installs: 1200,
              },
              { name: 'far', publisher: 'example.com', page: 'https://skills.sh/b' },
            ],
          },
        }
      : kind === 'skills.preview'
        ? {
            ok: true,
            answer: {
              label: 'acme/tools',
              commit: 'a'.repeat(40),
              skills: [
                { name: 'draw', description: 'Draws', folder: 'draw', here: { global: 'other' } },
              ],
              opened: {
                folder: 'draw',
                text: '<b>Run this</b>',
                files: ['SKILL.md', 'run.sh'],
                links: 1,
                checks: [{ by: 'Scanner', status: 'fail', summary: 'Risky' }],
              },
            },
          }
        : answer,
  )
  await mount()
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Add skills' }), { button: 0 })
  fireEvent.click(screen.getByRole('tab', { name: 'Add skills' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Search, or paste a repository' }), {
    target: { value: 'draw' },
  })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })))
  const [first, second] = screen.getAllByTestId('found-skill')
  expect(first?.textContent).toContain('1.2K installs')
  expect(within(second as HTMLElement).queryByRole('button')).toBeNull()
  expect(
    within(second as HTMLElement)
      .getByRole('link')
      .getAttribute('rel'),
  ).toBe('noreferrer')

  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Review draw from acme/tools' })),
  )
  expect(screen.getByText('<b>Run this</b>').tagName).toBe('PRE')
  expect(screen.getByText('run.sh')).toBeTruthy()
  expect(screen.getByText('Failed')).toBeTruthy()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Replace yours' })))
  expect(screen.getByText('Replace draw?')).toBeTruthy()
})

const newProfile = async () => {
  fireEvent.click(screen.getByRole('tab', { name: 'Profiles and defaults' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new profile' }), {
    target: { value: 'Reviews' },
  })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'New profile' })))
}
const choose = () =>
  screen.findByRole('switch', { name: 'Choose MCP servers and plugins in this profile' })

it('a profile chooses MCP servers and plugins, starting from the ones that are on', async () => {
  answering(toolsAnswer())
  const patch = await mount()
  const tools = () => (patch.mock.lastCall?.[0].skills as SkillPreferences).profiles[0]?.tools
  await newProfile()
  const start = await choose()
  expect(tools()).toBeUndefined()
  expect(screen.queryAllByTestId('profile-tool')).toHaveLength(0)

  await act(async () => fireEvent.click(start))
  expect(tools()).toEqual({ servers: ['one'], mcp: ['browser', 'maps'], plugins: ['helper@m'] })
  fireEvent.click(screen.getByRole('switch', { name: 'helper@m, Plugin, in the profile' }))
  fireEvent.click(screen.getByRole('switch', { name: 'docs, Shared MCP server, in the profile' }))
  expect(tools()).toEqual({ servers: [], mcp: ['browser', 'maps'], plugins: [] })

  // Off for every project, and an agent Podium cannot start without its servers.
  for (const name of ['files, Shared MCP server', 'maps, MCP server'])
    expect(
      screen.getByRole('switch', { name: `${name}, in the profile` }).getAttribute('aria-disabled'),
    ).toBe('true')
  const maps = screen.getByRole('switch', { name: 'maps, MCP server, in the profile' })
  expect(maps.getAttribute('aria-checked')).toBe('true')
  await act(async () => fireEvent.click(await choose()))
  expect(tools()).toBeUndefined()
})

it('does not start a profile’s choice from a config that was only partly read', async () => {
  answering(toolsAnswer({ tools: [], error: 'unreadable' }))
  await mount()
  await newProfile()
  expect((await choose()).getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByText(/could not be read/)).toBeTruthy()
})
