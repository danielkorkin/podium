import type { MachineQueryResultWire } from '@podium/client-core/machine-queries'
import type { SettingsRepository } from '@podium/client-graph/settings-repositories'
import { asRepoId, SkillPreferences, type SkillRule } from '@podium/model/browser'
import type { SkillPreviewAnswer, SkillWire } from '@podium/protocol'
import { autorun, observable, runInAction } from 'mobx'
import { afterEach, expect, it, vi } from 'vitest'
import type { EndedSkillCommand } from './add-skills'
import { SKILL_PAGE, type SkillsMachine, SkillsScreen } from './skills-screen'

const alpha = asRepoId('repo-alpha')
const agents = [
  { harness: 'claude-code', installed: true, switchable: true },
  { harness: 'codex', installed: true, switchable: true },
  { harness: 'grok', installed: true, switchable: false, reason: 'Only in its own file.' },
  { harness: 'opencode', installed: false, switchable: true },
  { harness: 'from-the-future', installed: true, switchable: true },
]
const skill = (name: string, readers: string[], more: Partial<SkillWire> = {}): SkillWire => ({
  name,
  description: `About ${name}`,
  scope: 'global',
  source: 'folder',
  path: `/home/me/${name}/SKILL.md`,
  agents: readers,
  ...more,
})
const FOUND = [
  skill('review', ['claude-code', 'opencode']),
  skill('review', ['codex']),
  skill('draw', ['grok']),
]

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

const beta = asRepoId('repo-beta')
const prefs = (more: Partial<SkillPreferences> = {}): SkillPreferences => ({
  ...SkillPreferences.parse({}),
  ...more,
})
const WEB = { id: 'web', name: 'Web', skills: ['review'] }

/** `rules` are alpha's, the project the page opens with. */
function setup(rules: SkillRule[] = [], more: Partial<SkillPreferences> = {}) {
  const state = observable(
    {
      skills: prefs({ projects: rules.length ? [{ repoId: alpha, rules }] : [], ...more }),
      machines: [
        { id: 'm1', name: 'laptop', online: true },
        { id: 'm2', name: 'server', online: true },
      ] as readonly SkillsMachine[],
    },
    {},
    { deep: false },
  )
  const asks: {
    machineId: string
    request: unknown
    signal: AbortSignal | undefined
    settle: (result: MachineQueryResultWire) => void
  }[] = []
  const mutate = vi.fn(async (_input: unknown) => ({
    outcome: 'applied',
    result: {},
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  }))
  const ended = vi.fn(
    async (): Promise<EndedSkillCommand> => ({
      ok: true,
      line: 'Added review',
      result: { added: ['review'] },
    }),
  )
  const screen = new SkillsScreen({
    adding: { client: { sync: { submit: { mutate } } } as never, ended },
    machines: () => state.machines,
    repositories: () =>
      [
        { repoId: alpha, name: 'alpha', checkouts: [{ machineId: 'm1' }, { machineId: 'm2' }] },
        { repoId: beta, name: 'beta', checkouts: [{ machineId: 'm2' }] },
      ] as never as SettingsRepository[],
    skills: () => state.skills,
    save: (next) => runInAction(() => (state.skills = next)),
    api: {
      machineQueries: {
        ask: {
          query: (input, options) =>
            new Promise((settle) => asks.push({ ...input, signal: options?.signal, settle })),
        },
      },
    },
  })
  // The page observes the screen for as long as it is open.
  stops.push(autorun(() => void [screen.groups.map((g) => g.visible.length), screen.offCount]))
  const answer = (skills = FOUND) => ({ ok: true, answer: { agents, skills } }) as const
  const open = async (skills = FOUND) => {
    const done = screen.load()
    asks.at(-1)?.settle(answer(skills))
    await done
  }
  const row = (name: string) => {
    const found = screen.rows.find((r) => r.name === name)
    if (!found) throw new Error(`no row ${name}`)
    return found
  }
  const rulesOf = (repoId = alpha) =>
    state.skills.projects.find((project) => project.repoId === repoId)?.rules
  const reply = async (value: object) => {
    asks.at(-1)?.settle({ ok: true, answer: value } as never)
    await new Promise((done) => setTimeout(done))
  }
  return { screen, state, asks, answer, open, row, rulesOf, mutate, ended, reply }
}

const shownNames = (screen: SkillsScreen) =>
  screen.matchingGroups.flatMap((group) => group.visible.map((row) => row.name))

it('merges the copies of a skill and names only the installed agents it knows', async () => {
  const { screen, open, row } = setup()
  await open()
  expect(screen.rows.map((r) => r.name)).toEqual(['draw', 'review'])
  expect(row('review').agents.map((a) => a.harness)).toEqual(['claude-code', 'codex'])
  expect(row('draw').canSwitch).toBe(false)
  expect(row('draw').enabled).toBe(true)
  expect(screen.unswitchable.map((a) => a.harness)).toEqual(['grok'])
})

it('switches a skill for one agent, then for all of them, in one project only', async () => {
  const { state, open, row, screen, rulesOf } = setup()
  await open()
  row('review').setFor('codex', false)
  expect(rulesOf()).toEqual([{ skill: 'review', harness: 'codex', enabled: false }])
  expect(row('review').enabled).toBe(true)
  expect(screen.offCount).toBe(1)
  row('review').setAll(false)
  expect(rulesOf()).toEqual([{ skill: 'review', enabled: false }])
  expect(state.skills.projects.map((project) => project.repoId)).toEqual([alpha])

  screen.pickProject(beta)
  await open()
  expect(row('review').enabled).toBe(true)
  screen.pickProject(alpha)
  await open()
  row('review').setAll(true)
  expect(rulesOf()).toEqual([])
})

it('follows a profile, shows what the project changes, and resets it', async () => {
  const { open, row, screen, rulesOf } = setup([], { profiles: [WEB] })
  screen.useProfile('web')
  await open([
    ...FOUND,
    skill('notes', ['codex']),
    skill('ours', ['codex'], { scope: 'project' }),
    skill('imagegen', ['codex'], { source: 'builtin' }),
  ])
  const on = () => screen.rows.filter((r) => r.enabled).map((r) => r.name)
  // Grok cannot leave `draw` out; the project's own and built-in skills are not the profile's.
  expect(on()).toEqual(['draw', 'imagegen', 'ours', 'review'])
  row('notes').setAll(true)
  expect(rulesOf()).toEqual([{ skill: 'notes', enabled: true }])
  expect([row('notes').changed, row('review').changed]).toEqual([true, false])
  row('notes').reset()
  expect(rulesOf()).toEqual([])
  expect(row('notes').enabled).toBe(false)
  screen.useProfile('')
  expect(row('notes').enabled).toBe(true)
})

it('saves a project’s skills as a profile, which it then uses', async () => {
  const { open, row, screen, state, rulesOf } = setup([
    { skill: 'notes', enabled: false },
    { skill: 'review', harness: 'codex', enabled: false },
    { skill: 'verify', enabled: false },
  ])
  await open([...FOUND, skill('notes', ['codex']), skill('ours', ['codex'], { scope: 'project' })])
  const before = screen.rows.map((r) => [r.name, r.enabled, r.enabledFor('codex')])
  screen.saveAsProfile(' Mine ')
  expect(state.skills.profiles).toMatchObject([{ name: 'Mine', skills: ['draw', 'review'] }])
  expect(screen.profile?.name).toBe('Mine')
  expect(rulesOf()?.map((rule) => rule.skill)).toEqual(['review', 'verify'])
  expect(screen.rows.map((r) => [r.name, r.enabled, r.enabledFor('codex')])).toEqual(before)
  expect(row('notes').changed).toBe(false)
})

it('edits a profile and the default without touching the projects there are', async () => {
  const { open, row, screen, state } = setup([], { profiles: [WEB] })
  screen.show('profiles')
  expect(screen.hasTarget).toBe(false)
  screen.setDefaultProfile('web')
  expect(state.skills.defaultProfileId).toBe('web')
  expect(state.skills.projects).toEqual([
    { repoId: alpha, rules: [] },
    { repoId: beta, rules: [] },
  ])
  expect(screen.usedBy('web')).toBe(0)

  screen.createProfile('Codex only')
  await open([skill('notes', ['codex']), skill('imagegen', ['codex'], { source: 'builtin' })])
  expect(screen.rows.map((r) => [r.name, r.enabled])).toEqual([['notes', false]])
  row('notes').setAll(true)
  screen.renameProfile('Codex')
  expect(screen.profile).toMatchObject({ name: 'Codex', skills: ['notes'] })
  expect(state.skills.profiles[0]).toEqual(WEB)
  screen.deleteProfile('web')
  expect(state.skills.defaultProfileId).toBe('')
})

it('keeps a choice for a skill this machine does not have, and can remove it', async () => {
  const { screen, open, row, rulesOf } = setup([
    { skill: 'elsewhere', harness: 'codex', enabled: false },
  ])
  await open()
  expect(screen.rows.map((r) => r.name)).toEqual(['draw', 'elsewhere', 'review'])
  expect(screen.groups.map((g) => g.origin)).toEqual(['personal', 'named'])
  expect(row('elsewhere').missing).toBe(true)
  row('elsewhere').reset()
  expect(rulesOf()).toEqual([])
  expect(screen.rows.map((r) => r.name)).toEqual(['draw', 'review'])
})

it('narrows by text and by switched off', async () => {
  const { screen, open } = setup([{ skill: 'review', enabled: false }])
  await open()
  screen.search('ABOUT dr')
  expect(shownNames(screen)).toEqual(['draw'])
  screen.search('')
  screen.setOnlyOff(true)
  expect(shownNames(screen)).toEqual(['review'])
})

it('never shows one place’s answer in another', async () => {
  const { screen, asks, answer } = setup()
  const first = screen.load()
  screen.pickMachine('m2')
  const second = screen.load()
  expect(asks[0]?.signal?.aborted).toBe(true)
  asks[1]?.settle(answer([skill('mine', ['codex'])]))
  await second
  asks[0]?.settle(answer())
  await first
  expect(screen.rows.map((r) => r.name)).toEqual(['mine'])
  expect(screen.loading).toBe(false)
  screen.pickMachine('m1')
  expect(screen.shown).toBeNull()
})

it('says why a machine could not answer, and asks again', async () => {
  const { screen, asks, open } = setup()
  const failed = screen.load()
  asks[0]?.settle({ ok: false, reason: 'machine-too-old', message: '' })
  await failed
  expect(screen.error).toBe('laptop runs an older Podium. Update it.')
  await open()
  expect(screen.error).toBeNull()
  expect(screen.rows).toHaveLength(2)
})

it('asks nothing without a machine', async () => {
  const { screen, state, asks } = setup()
  runInAction(() => (state.machines = []))
  await screen.load()
  expect(asks).toHaveLength(0)
  expect(screen.loading).toBe(false)
})

it('groups skills by where they come from, and opens the person’s own', async () => {
  const claude = ['claude-code']
  const { screen, open, row } = setup()
  await open([
    skill('verify-ours', claude, { scope: 'project' }),
    skill('ship', claude, { source: 'command' }),
    skill('tools:b', claude, { source: 'plugin', plugin: 'tools' }),
    skill('art:a', claude, { source: 'plugin', plugin: 'art' }),
    skill('anthropic-skills:pdf', claude, { source: 'account' }),
    skill('imagegen', ['codex'], { source: 'builtin' }),
    // The project's copy decides the group; the choice covers both.
    skill('ship', ['codex'], { scope: 'project', description: 'Ours' }),
  ])
  expect(screen.groups.map((g) => [g.key, g.open, g.rows.map((r) => r.name)])).toEqual([
    ['project', true, ['ship', 'verify-ours']],
    ['plugin art', false, ['art:a']],
    ['plugin tools', false, ['tools:b']],
    ['account', false, ['anthropic-skills:pdf']],
    ['builtin', false, ['imagegen']],
  ])
  expect(row('ship').description).toBe('Ours')
  expect(row('ship').alsoFrom).toEqual(['your skills'])
  screen.groups[1]?.toggleOpen()
  expect(shownNames(screen)).toEqual(['ship', 'verify-ours', 'art:a'])
  screen.search('imagegen')
  expect(shownNames(screen)).toEqual(['imagegen'])
})

it('switches a whole plugin with one save, and shows a long one in pages', async () => {
  const names = Array.from({ length: SKILL_PAGE + 5 }, (_, i) => `big:${i}`)
  const { screen, rulesOf, open } = setup([{ skill: 'review', enabled: false }])
  await open(names.map((n) => skill(n, ['claude-code'], { source: 'plugin', plugin: 'big' })))
  const group = screen.groups.find((g) => g.plugin === 'big')
  if (!group) throw new Error('no plugin group')
  group.toggleOpen()
  expect(group.visible).toHaveLength(SKILL_PAGE)
  group.showMore()
  expect(group.visible).toHaveLength(names.length)
  group.setAll(false)
  expect(rulesOf()).toHaveLength(names.length + 1)
  expect(group.enabled).toBe(false)
  expect(group.offCount).toBe(names.length)
  group.setAll(true)
  expect(rulesOf()).toEqual([{ skill: 'review', enabled: false }])
})

it('shows as off, and does not offer, what an agent’s own config has off', async () => {
  const { open, row, rulesOf } = setup()
  await open([
    skill('mixed', ['claude-code', 'codex'], { offIn: ['codex'] }),
    skill('gone', ['codex'], { offIn: ['codex'] }),
    skill('part', ['codex'], { scope: 'project', within: 'apps/web' }),
  ])
  expect([row('gone').enabled, row('gone').canSwitch]).toEqual([false, false])
  expect(row('mixed').enabled).toBe(true)
  row('mixed').setAll(false)
  expect(rulesOf()).toEqual([{ skill: 'mixed', enabled: false }])
  expect(row('part').within).toBe('apps/web')
})

it('switches off by name a skill no folder holds', async () => {
  const { screen, rulesOf, open } = setup()
  await open()
  expect(screen.switchOffByName(' * ')).toBe(false)
  expect(rulesOf()).toBeUndefined()
  expect(screen.switchOffByName(' /verify ')).toBe(true)
  expect(rulesOf()).toEqual([{ skill: 'verify', enabled: false }])
  expect(screen.groups.at(-1)?.rows.map((r) => r.name)).toEqual(['verify'])
})

const COMMIT = 'a'.repeat(40)
const repository = (opened?: string): SkillPreviewAnswer => ({
  label: 'acme/tools',
  commit: COMMIT,
  skills: [
    { name: 'review', description: 'Reviews', folder: 'skills/review' },
    { name: 'draw', description: 'Draws', folder: 'skills/draw', here: { global: 'same' } },
  ],
  ...(opened ? { opened: { folder: opened, text: '# Hi', files: ['SKILL.md'], links: 0 } } : {}),
})

it('searches for words, and opens what is a repository instead', async () => {
  const { screen, asks, reply } = setup()
  const { add } = screen
  screen.show('add')
  add.setText('code review')
  void add.submit()
  expect(asks.at(-1)?.request).toEqual({ catalogue: 'skills.sh', query: 'code review' })
  await reply({ skills: [{ name: 'review', publisher: 'acme', page: 'https://skills.sh/a' }] })
  expect(add.found?.skills.map((found) => found.name)).toEqual(['review'])

  add.setText('acme/tools')
  void add.submit()
  // Nobody said it is public, so its checks are not asked for.
  expect(asks.at(-1)?.request).toEqual({ source: 'acme/tools' })
  await reply(repository())
  expect(add.opened?.label).toBe('acme/tools')
  add.back()
  expect(add.opened).toBeNull()
  expect(add.found).not.toBeNull()
})

it('adds what was looked at, then reads the list again without the skill its address names', async () => {
  const { screen, asks, reply, mutate, state } = setup([], {
    profiles: [WEB, { ...WEB, id: 'art', skills: [] }],
  })
  const { add } = screen
  screen.show('add')
  void add.open('acme/tools@review', true)
  await reply(repository('skills/review'))
  expect(add.skill?.name).toBe('review')
  add.back()
  expect(add.opened?.skills).toHaveLength(2)
  add.pick('skills/review', true)
  const adding = add.add(add.pickedSkills, false)
  await vi.waitFor(() => expect(asks).toHaveLength(2))
  await reply(repository('skills/review'))
  await adding
  expect(mutate.mock.calls[0]?.[0]).toMatchObject({
    command: 'effects.create',
    input: {
      kind: 'skill.add',
      target: { kind: 'machine', id: 'm1' },
      input: { source: 'acme/tools@review', commit: COMMIT, folders: ['skills/review'] },
    },
  })
  expect(add.skill).toBeUndefined()
  expect(add.pickedSkills).toEqual([])
  expect(add.notice).toMatchObject({ ok: true, added: ['review'], everywhere: true })
  screen.addToProfile('art', ['review'])
  expect(state.skills.profiles.map((profile) => profile.skills)).toEqual([['review'], ['review']])
})

it('adds to one project, on a machine that has it', async () => {
  const { screen, asks, reply, mutate } = setup()
  const { add } = screen
  screen.show('add')
  add.addTo(beta)
  expect(screen.machine?.id).toBe('m2')
  void add.open('acme/tools', true, 'skills/draw')
  expect(asks.at(-1)).toMatchObject({ machineId: 'm2', request: { repoId: beta } })
  await reply(repository('skills/draw'))
  // It is in the home folder, not in this project.
  const { skill: read } = add
  if (!read) throw new Error('nothing open')
  expect(add.hereOf(read)).toBeUndefined()
  void add.add([read], false)
  await vi.waitFor(() => expect(mutate).toHaveBeenCalled())
  expect(mutate.mock.calls[0]?.[0]).toMatchObject({ input: { input: { repoId: beta } } })
})

it('says what was kept, and lets go of a request that a newer one replaced', async () => {
  const { screen, asks, reply, ended } = setup()
  const { add } = screen
  screen.show('add')
  void add.open('acme/old', true)
  void add.open('acme/tools', true)
  expect(asks[0]?.signal?.aborted).toBe(true)
  await reply(repository())
  ended.mockResolvedValueOnce({
    ok: false,
    code: 'exists',
    line: 'Failed: Another skill has that name.',
    result: { added: ['draw'], kept: ['review'] },
  })
  void add.add(add.opened?.skills ?? [], false)
  await vi.waitFor(() => expect(add.notice?.notes).toEqual(['Added: draw', 'Not replaced: review']))
})

it('removes an added skill, tells when it was edited, and opens its repository for an update', async () => {
  const { screen, open, row, asks, mutate, ended } = setup()
  await open([
    skill('Review It', ['codex'], {
      path: '/home/me/.agents/skills/review-it/SKILL.md',
      added: { label: 'acme/tools', source: 'https://github.com/acme/tools' },
    }),
  ])
  ended.mockResolvedValueOnce({ ok: false, code: 'changed', line: 'Failed', result: {} })
  expect(await screen.add.remove(row('Review It'), false)).toBe('changed')
  expect(await screen.add.remove(row('Review It'), true)).toBe('done')
  expect(screen.add.notice?.line).toBe('Removed Review It')
  expect(mutate.mock.calls[1]?.[0]).toMatchObject({
    input: { kind: 'skill.remove', input: { name: 'review-it', evenIfChanged: true } },
  })
  screen.add.checkForUpdate(row('Review It'))
  expect(screen.tab).toBe('add')
  expect(screen.add.repository).toBeUndefined()
  expect(asks.at(-1)?.request).toEqual({
    source: 'https://github.com/acme/tools',
    skill: 'review-it',
  })
})
