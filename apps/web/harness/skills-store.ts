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
import type { FoundSkillWire, SkillPreviewAnswer } from '@podium/protocol'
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
  skill('slide-maker', 'Turns an outline into a slide deck.', ['claude-code', 'codex'], {
    added: { label: 'acme/office-skills', source: 'https://github.com/acme/office-skills' },
  }),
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

const FOUND: FoundSkillWire[] = [
  {
    name: 'accessible-forms',
    publisher: 'acme/web-skills',
    source: 'acme/web-skills@accessible-forms',
    page: 'https://skills.sh/acme/web-skills/accessible-forms',
    installs: 184_200,
  },
  {
    name: 'form-review-with-a-rather-long-name-that-has-to-wrap',
    description: 'Checks labels, errors and keyboard order in every form a change touches.',
    publisher: 'example/reviews',
    source: 'example/reviews@forms',
    page: 'https://skills.sh/example/reviews/forms',
    stars: 950,
  },
  {
    name: 'forms',
    publisher: 'docs.example.com',
    page: 'https://skills.sh/docs.example.com/forms',
    installs: 310,
  },
]
const repository = (wanted: string | undefined): SkillPreviewAnswer => ({
  label: 'acme/web-skills',
  commit: '5f2c9e1'.padEnd(40, '0'),
  skills: [
    {
      name: 'accessible-forms',
      description:
        'Builds and reviews forms that work with a keyboard and a screen reader. Use it whenever a change adds or edits a form.',
      folder: 'skills/accessible-forms',
    },
    {
      name: 'code-review',
      description: 'Reviews a pull request.',
      folder: 'skills/code-review',
      here: { global: 'other', project: 'other' },
    },
    {
      name: 'color-contrast',
      description: 'Checks text against its background.',
      folder: 'skills/color-contrast',
      here: { global: 'same' },
    },
    {
      name: 'landmarks',
      description: 'Names the regions of a page.',
      folder: 'skills/landmarks',
      here: { global: 'older' },
    },
  ],
  ...(wanted
    ? {
        opened: {
          folder: wanted,
          text: `---\nname: accessible-forms\ndescription: Builds and reviews forms.\n---\n\n# Accessible forms\n\n1. Give every field a label that stays visible.\n2. Say what is wrong next to the field, in words.\n3. Run scripts/check.mjs on the page and fix what it lists.\n`,
          files: ['SKILL.md', 'scripts/check.mjs', 'references/labels.md'],
          links: 1,
          checks: [
            { by: 'Example Scanner', status: 'pass', summary: 'No known risks.' },
            { by: 'Sample Audit', status: 'warn', summary: 'Runs a script that reads your files.' },
          ],
        },
      }
    : {}),
})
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
  sync: {
    submit: {
      async mutate({
        input,
      }: {
        input: { id: string; kind: string; target: object; input: object }
      }) {
        const names = (input.input as { folders?: string[] }).folders ?? []
        pool.apply({
          type: 'update',
          rows: [
            {
              kind: 'effect',
              id: input.id,
              value: {
                ...input,
                cancelRequested: false,
                machineId: laptop,
                result: { added: names.map((folder) => folder.split('/').at(-1)) },
                effect: { status: 'succeeded', attempts: 1 },
              } as never,
            },
          ],
        })
        const receipt = { feedId: 'f', epoch: 'e', seq: 1 }
        return { outcome: 'applied', result: {}, receipt, replayed: false }
      },
    },
  },
  machineQueries: {
    ask: {
      async query({
        kind,
        request,
      }: {
        kind: string
        request: { repoId?: string; source?: string; skill?: string }
      }) {
        if (scene === 'error') return { ok: false, reason: 'timeout', message: '' }
        if (kind === 'skills.search') return { ok: true, answer: { skills: FOUND } }
        if (kind === 'skills.preview') {
          const named = request.source?.split('@')[1]
          const wanted = request.skill ?? (named && `skills/${named}`)
          return { ok: true, answer: repository(wanted) }
        }
        if (kind === 'harness.tools') return { ok: true, answer: { harnesses: HARNESSES } }
        const agents = [
          ...all.map((harness) => ({
            harness,
            installed: true,
            switchable: true,
            pluginNamesStay: harness === 'claude-code',
          })),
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
