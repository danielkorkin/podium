/** The Skills harness's data: two machines, two projects, choices already made, and an answer. */
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { headerEntities } from '@podium/client-graph/header-entities'
import { seedFixtureMachines } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import {
  AgentToolsPolicy,
  asMachineId,
  asRepoId,
  type SkillPreferences,
} from '@podium/model/browser'
import type { PodiumSettings } from '@podium/runtime'
import { observable, runInAction } from 'mobx'

const scene = new URLSearchParams(location.search).get('scene')
const laptop = asMachineId('m-laptop')
const server = asMachineId('m-server')
const site = asRepoId('repo-site')
const app = asRepoId('repo-app')

const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
pool.sources.register(['settingsCatalog'], {
  read: () => ({ machines: [laptop, server], repositories: [] }),
} as never)
pool.apply({
  type: 'update',
  rows: [
    { kind: 'repo', id: site, value: { id: site, name: 'website', path: '/src/website' } as never },
    { kind: 'repo', id: app, value: { id: app, name: 'app', path: '/src/app' } as never },
  ],
})
headerEntities(pool).apply([
  ...seedFixtureMachines(pool, [
    { id: laptop, name: 'laptop', online: true },
    { id: server, name: 'server', online: false },
  ] as never),
  ...[site, app].map((repoId, i) => ({
    kind: 'repository' as const,
    id: `scan${i}`,
    value: { kind: 'repository', machineId: laptop, repoId, path: `/src/${i}`, worktrees: [] },
  })),
] as never)
headerEntities(pool).order('repository', ['scan0', 'scan1'])
export const useWorklistPool = (): MobxPool => pool

const skills: SkillPreferences = {
  projects: [
    {
      repoId: app,
      rules: [
        { skill: 'deploy-preview', harness: 'codex', enabled: false },
        { skill: 'design-kit:forms', enabled: false },
        { skill: 'old-release-notes', enabled: false },
      ],
    },
    { repoId: site, profileId: 'web', rules: [{ skill: 'slide-maker', enabled: true }] },
  ],
  profiles: [
    {
      id: 'web',
      name: 'Web work',
      skills: ['code-review', 'deploy-preview', 'design-kit:charts', 'design-kit:forms', 'seo'],
      tools: {
        servers: ['docs'],
        mcp: ['browser', 'maps', 'old-search'],
        plugins: ['design-kit@example-market'],
      },
    },
    { id: 'writing', name: 'Writing', skills: ['slide-maker', 'anthropic-skills:docx'] },
  ],
  defaultProfileId: 'web',
}
const agentTools = AgentToolsPolicy.parse({
  servers: [
    { id: 'docs', name: 'docs', transport: { type: 'http', url: 'https://mcp.example.com/docs' } },
    {
      id: 'staging',
      name: 'staging-db',
      enabled: false,
      transport: { type: 'stdio', command: 'uvx' },
    },
  ],
})
export const settings = observable(
  { skills, agentTools },
  {},
  { deep: false },
) as never as PodiumSettings
export const patch = (next: Partial<PodiumSettings>): void =>
  runInAction(() => Object.assign(settings, next))

const all = ['claude-code', 'codex', 'opencode']
const skill = (name: string, description: string, agents: string[], more: object = {}) => ({
  name,
  description,
  scope: 'global',
  source: 'folder',
  path: `/home/me/.agents/skills/${name}/SKILL.md`,
  agents,
  ...more,
})
const GLOBAL = [
  skill('code-review', 'Reviews the current change for bugs, risks and missing tests.', [
    ...all,
    'grok',
  ]),
  skill(
    'deploy-preview',
    'Builds the branch, uploads it to a preview address and checks that the page loads. Use it when someone asks to see a change before it is merged, or wants a link to share.',
    all,
  ),
  skill('slide-maker', 'Turns an outline into a slide deck.', ['claude-code', 'codex']),
  skill('grok-notes', 'Keeps notes between sessions.', ['grok']),
  skill('standup', 'Writes the daily update from yesterday’s commits.', ['claude-code', 'grok'], {
    offIn: ['claude-code'],
    source: 'command',
  }),
  ...['charts', 'forms', 'tables'].map((name) =>
    skill(`design-kit:${name}`, `Builds ${name} in the house style.`, ['claude-code'], {
      source: 'plugin',
      plugin: 'design-kit',
    }),
  ),
  skill('pdf:pdf', 'Reads, fills and creates PDF files.', ['codex'], {
    source: 'plugin',
    plugin: 'pdf',
  }),
  skill('anthropic-skills:docx', 'Creates and edits Word documents.', ['claude-code'], {
    source: 'account',
  }),
  skill('imagegen', 'Generates or edits images.', ['codex'], { source: 'builtin' }),
]
const PROJECT = [
  skill('brand-voice', 'How this project writes to its readers.', all, {
    scope: 'project',
  }),
  skill('code-review', 'Reviews a change by this project’s rules.', all, { scope: 'project' }),
  skill('storybook', 'Adds a story for a component.', all, {
    scope: 'project',
    within: 'packages/ui',
  }),
]

const own = (kind: string, name: string) => ({ kind, name, scope: 'global', enabled: true })
const HARNESSES = [
  {
    harness: 'claude-code',
    mcpSwitch: 'off',
    pluginSwitch: 'off',
    tools: [
      own('mcp', 'browser'),
      own('mcp', 'tracker'),
      own('plugin', 'design-kit@example-market'),
      own('plugin', 'reviewer@example-market'),
    ],
  },
  { harness: 'codex', mcpSwitch: 'off', pluginSwitch: 'off', tools: [own('mcp', 'browser')] },
  { harness: 'antigravity', mcpSwitch: 'none', pluginSwitch: 'none', tools: [own('mcp', 'maps')] },
]

const trpc = {
  machineQueries: {
    ask: {
      async query({ kind, request }: { kind: string; request: { repoId?: string } }) {
        if (scene === 'error') return { ok: false, reason: 'timeout', message: '' }
        if (kind === 'harness.tools') return { ok: true, answer: { harnesses: HARNESSES } }
        const agents = [
          ...all.map((harness) => ({ harness, installed: true, switchable: true })),
          {
            harness: 'grok',
            installed: true,
            switchable: false,
            reason:
              'Grok switches skills off only in its own config file, for every session at once.',
          },
        ]
        const skills = scene === 'empty' ? [] : [...GLOBAL, ...(request.repoId ? PROJECT : [])]
        return { ok: true, answer: { agents, skills } }
      },
    },
  },
}
export const useSettingsTrpc = () => trpc as never
