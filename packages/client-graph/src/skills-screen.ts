/**
 * THE SKILLS PAGE'S VIEW MODEL. Two tabs over one list of skills: a project, where a switch
 * changes that project only, and a profile, a set of skills several projects can use.
 *
 * - The list is a request answer (`skills.list`): what is on the machine's disk now, asked when the
 *   page opens or its place changes, dropped with the page and never stored.
 * - The choices are the personal setting `skills`, read live and written whole by `save`.
 */

import { randomUUID } from '@podium/client-core/id'
import {
  askMachine,
  isMachineQueryError,
  type MachineQueryApi,
  machineQueryReasonText,
} from '@podium/client-core/machine-queries'
import type { SettingsRepository } from './settings-repositories'
import { lazy } from '@podium/mobx-helpers'
import {
  type AgentToolSelection,
  asRepoId,
  HarnessAgent,
  projectSkills,
  type RepoId,
  SkillName,
  type SkillPreferences,
  type SkillProfile,
  type SkillRule,
  skillRuleFor,
  withDefaultProfile,
  withoutProfile,
  withProjectSkills,
  withSkillRule,
} from '@podium/model/browser'
import { MACHINE_QUERY_KINDS, type SkillAgentWire, type SkillWire } from '@podium/protocol'
import { action, compareShallow, observable, observableRef, runInAction } from 'mobx'
import { AddSkills, type AddSkillsSources } from './add-skills'

/** How many rows of one group are drawn before "Show more". */
export const SKILL_PAGE = 100

/** A machine as this page reads it. */
export interface SkillsMachine {
  readonly id: string
  readonly name: string
  readonly online: boolean
}

export interface SkillsSources {
  readonly machines: () => readonly SkillsMachine[]
  readonly repositories: () => readonly SettingsRepository[]
  readonly skills: () => SkillPreferences
  readonly save: (skills: SkillPreferences) => unknown
  readonly api: MachineQueryApi
  readonly adding: AddSkillsSources
}

/** An agent program installed on the machine. */
export interface SkillsAgent {
  readonly harness: HarnessAgent
  readonly switchable: boolean
  readonly pluginNamesStay: boolean
  readonly reason: string | undefined
}

const knownAgent = (agent: SkillAgentWire): SkillsAgent[] => {
  // A newer daemon may name an agent program this build does not know: no rule can name it.
  const harness = HarnessAgent.safeParse(agent.harness)
  return agent.installed && harness.success
    ? [
        {
          harness: harness.data,
          switchable: agent.switchable,
          pluginNamesStay: agent.pluginNamesStay === true,
          reason: agent.reason,
        },
      ]
    : []
}

/**
 * Where a skill comes from, as the page groups them. `named`: found nowhere on this machine, so
 * only a choice names it.
 */
export type SkillOrigin = 'project' | 'personal' | 'plugin' | 'account' | 'builtin' | 'named'
const ORIGINS: readonly SkillOrigin[] = [
  'project',
  'personal',
  'plugin',
  'account',
  'builtin',
  'named',
]
/** The groups a person made themselves start open; a plugin may hold a hundred skills. */
// side-state: declaration: a constant, never changed
const STARTS_OPEN: ReadonlySet<SkillOrigin> = new Set(['project', 'personal', 'named'])

const originOf = (skill: SkillWire): SkillOrigin =>
  skill.source === 'folder' || skill.source === 'command'
    ? skill.scope === 'project'
      ? 'project'
      : 'personal'
    : skill.source
const rank = (skill: SkillWire): number => ORIGINS.indexOf(originOf(skill))

/** One skill, by name, in the place the page shows. */
export class SkillRow {
  constructor(
    readonly name: string,
    readonly screen: SkillsScreen,
  ) {}

  // What is on the machine
  @lazy({ equals: compareShallow }) private get found(): readonly SkillWire[] {
    return this.screen.foundByName.get(this.name) ?? []
  }
  /** Only a choice or the profile names it: it is not on this machine. */
  @lazy get missing(): boolean {
    return this.found.length === 0
  }
  @lazy get description(): string {
    return (
      this.main?.description || (this.found.find((skill) => skill.description)?.description ?? '')
    )
  }
  @lazy get path(): string | undefined {
    return this.main?.path || undefined
  }
  /** The first of the places it was found in, which decides its group. */
  @lazy private get main(): SkillWire | undefined {
    return [...this.found].sort((a, b) => rank(a) - rank(b))[0]
  }
  @lazy get origin(): SkillOrigin {
    return this.main ? originOf(this.main) : 'named'
  }
  @lazy get plugin(): string | undefined {
    return this.main?.plugin
  }
  /** Where it was added from, when Podium or `npx skills` added it. */
  @lazy get added(): SkillWire['added'] {
    return this.main?.added
  }
  /** The folder it is in, which an agent may not call it by. */
  @lazy get folderName(): string | undefined {
    return this.main?.path.split(/[\\/]/).at(-2)
  }
  /** A slash-command file. */
  @lazy get isCommand(): boolean {
    return this.main?.source === 'command'
  }
  /** A plugin that only this project switches on. */
  @lazy get projectPlugin(): boolean {
    return this.origin === 'plugin' && this.main?.scope === 'project'
  }
  /** The other places with a skill of this name. A choice goes by name, so it covers them too. */
  @lazy({ equals: compareShallow }) get alsoFrom(): readonly string[] {
    const from = (skill: SkillWire): string => {
      const origin = originOf(skill)
      if (origin === 'plugin') return `plugin ${skill.plugin}`
      return (
        ({ project: 'this project', personal: 'your skills', account: 'your account' }[
          origin as string
        ] as string) ?? 'an agent’s own skills'
      )
    }
    const main = this.main
    if (!main) return []
    const own = from(main)
    return [...new Set(this.found.map(from))].filter((place) => place !== own)
  }
  /** The installed agents that read it. */
  @lazy({ equals: compareShallow }) get agents(): readonly SkillsAgent[] {
    return this.screen.agents.filter((agent) =>
      this.found.some((skill) => skill.agents.includes(agent.harness)),
    )
  }

  // Whether it is on
  /**
   * Whether a profile decides about it for this agent: it follows the person into every project.
   * The machine makes the same choice at a start (`apps/daemon/src/skills/profile.ts`).
   */
  private followsProfile(harness: HarnessAgent): boolean {
    const read = this.found.filter((skill) => skill.agents.includes(harness))
    return (
      read.length > 0 &&
      read.every((skill) => skill.scope === 'global' && skill.source !== 'builtin')
    )
  }
  /** A profile can hold it. */
  @lazy get fitsProfile(): boolean {
    return this.missing || this.agents.some((agent) => this.followsProfile(agent.harness))
  }
  /** Without the project's own rules. */
  private baseFor(harness: HarnessAgent): boolean {
    return (
      this.screen.profile === undefined ||
      !this.followsProfile(harness) ||
      this.screen.profileSkills.has(this.name)
    )
  }
  /** The agent's own config has it off, which Podium cannot change. */
  offInOwnConfig(harness: HarnessAgent): boolean {
    return this.found.some((skill) => skill.offIn?.includes(harness))
  }
  /** Only sessions started in or below this folder of the project have it. */
  @lazy get within(): string | undefined {
    return this.main?.within
  }
  enabledFor(harness: HarnessAgent): boolean {
    if (this.screen.tab === 'profiles') return this.screen.profileSkills.has(this.name)
    return skillRuleFor(this.screen.rules, this.name, harness) ?? this.baseFor(harness)
  }
  @lazy({ equals: compareShallow }) private get switchable(): readonly SkillsAgent[] {
    return this.agents.filter((agent) => agent.switchable && !this.offInOwnConfig(agent.harness))
  }
  @lazy get canSwitch(): boolean {
    return this.switchable.length > 0
  }
  /** On for at least one agent; one that cannot be switched always has it. */
  @lazy get enabled(): boolean {
    if (this.switchable.length > 0) return this.switchable.some((a) => this.enabledFor(a.harness))
    return this.agents.length === 0 || this.agents.some((a) => !this.offInOwnConfig(a.harness))
  }
  /** Off for at least one agent, or by a choice for a skill that is not here. */
  @lazy get hasOff(): boolean {
    return this.missing
      ? this.own.some((rule) => !rule.enabled)
      : this.switchable.some((agent) => !this.enabledFor(agent.harness))
  }
  /** The project's own rules for it. */
  @lazy({ equals: compareShallow }) get own(): readonly SkillRule[] {
    return this.screen.rules.filter((rule) => rule.skill === this.name)
  }
  /** The project has it otherwise than its profile says. */
  @lazy get changed(): boolean {
    return (
      this.screen.profile !== undefined &&
      this.own.length > 0 &&
      this.switchable.some((a) => this.enabledFor(a.harness) !== this.baseFor(a.harness))
    )
  }

  // Changes
  /** The project's rules with this skill switched for one agent, or for all. */
  ruled(
    rules: readonly SkillRule[],
    harness: HarnessAgent | undefined,
    enabled: boolean,
  ): SkillRule[] {
    const bases = new Set(
      harness ? [this.baseFor(harness)] : this.switchable.map((a) => this.baseFor(a.harness)),
    )
    const base = bases.size > 1 ? undefined : ([...bases][0] ?? true)
    return withSkillRule(rules, this.name, harness, enabled, base)
  }
  /** For every agent, in the project or the profile shown. */
  setAll(enabled: boolean): void {
    this.screen.switchRows([this], enabled)
  }
  /** For one agent, in the project shown. */
  setFor(harness: HarnessAgent, enabled: boolean): void {
    this.screen.saveRules(this.ruled(this.screen.rules, harness, enabled))
  }
  /** Drop the project's rules for it, or take it out of the profile. */
  reset(): void {
    if (this.screen.tab === 'profiles') this.screen.switchRows([this], false)
    else this.screen.saveRules(this.screen.rules.filter((rule) => rule.skill !== this.name))
  }
}

/** The skills of one origin: the project's, the person's own, one plugin's… */
export class SkillGroup {
  readonly origin: SkillOrigin
  readonly plugin: string | undefined
  constructor(
    readonly key: string,
    readonly rows: readonly SkillRow[],
    private readonly screen: SkillsScreen,
  ) {
    this.origin = rows[0]?.origin ?? 'named'
    this.plugin = rows[0]?.plugin
  }

  @lazy({ equals: compareShallow }) get matches(): readonly SkillRow[] {
    return this.rows.filter((row) => this.screen.isMatch(row))
  }
  @lazy({ equals: compareShallow }) get visible(): readonly SkillRow[] {
    return this.open ? this.matches.slice(0, this.screen.limits.get(this.key) ?? SKILL_PAGE) : []
  }
  /** While the list is narrowed every group shows what matches. */
  @lazy get open(): boolean {
    return (
      this.screen.narrowed || (this.screen.opened.get(this.key) ?? STARTS_OPEN.has(this.origin))
    )
  }
  @lazy get offCount(): number {
    return this.rows.reduce((count, row) => count + (row.hasOff ? 1 : 0), 0)
  }
  /** The installed agents that read at least one of them. */
  @lazy({ equals: compareShallow }) get agents(): readonly SkillsAgent[] {
    return this.screen.agents.filter((agent) => this.rows.some((row) => row.agents.includes(agent)))
  }
  @lazy get canSwitch(): boolean {
    return this.rows.some((row) => row.canSwitch)
  }
  @lazy get enabled(): boolean {
    return !this.canSwitch || this.rows.some((row) => row.canSwitch && row.enabled)
  }

  @action toggleOpen(): void {
    this.screen.opened.set(this.key, !this.open)
  }
  @action showMore(): void {
    const { limits } = this.screen
    limits.set(this.key, (limits.get(this.key) ?? SKILL_PAGE) + SKILL_PAGE)
  }
  /** Every skill of the group, for every agent, in one save. */
  setAll(enabled: boolean): void {
    this.screen.switchRows(
      this.rows.filter((row) => row.canSwitch),
      enabled,
    )
  }
}

interface Answer {
  readonly place: string
  readonly agents: readonly SkillsAgent[]
  readonly skills: readonly SkillWire[]
  readonly truncated: boolean
}

export type SkillsTab = 'project' | 'profiles' | 'add'

export class SkillsScreen {
  @observable accessor tab: SkillsTab = 'project'
  @observable accessor pickedRepoId: RepoId | undefined = undefined
  /** The profile being edited in the profiles tab. */
  @observable accessor editingId: string | undefined = undefined
  @observable accessor pickedMachineId: string | undefined = undefined
  @observable accessor query = ''
  @observable accessor onlyOff = false
  /** The groups a person opened or closed, and how far each is shown, by group key. */
  readonly opened = observable.map<string, boolean>()
  readonly limits = observable.map<string, number>()
  @observable accessor loading = false
  @observable accessor error: string | null = null
  @observableRef private accessor answer: Answer | null = null
  private asking: AbortController | undefined

  readonly add: AddSkills

  constructor(private readonly sources: SkillsSources) {
    this.add = new AddSkills(this, sources.adding)
  }
  get api(): MachineQueryApi {
    return this.sources.api
  }

  // Where
  private get skills(): SkillPreferences {
    return this.sources.skills()
  }
  /** The project shown, or added to; undefined in the profiles tab, or without a project. */
  @lazy get repoId(): RepoId | undefined {
    if (this.tab === 'add') return this.add.repository && this.add.repoId
    if (this.tab === 'profiles') return undefined
    const rows = this.repositories
    const row = rows.find((candidate) => candidate.repoId === this.pickedRepoId) ?? rows[0]
    return row && asRepoId(row.repoId)
  }
  /** A tab with nothing picked has no skills to show. */
  @lazy get hasTarget(): boolean {
    if (this.tab === 'add') return false
    return this.tab === 'project' ? this.repoId !== undefined : this.profile !== undefined
  }
  @lazy({ equals: compareShallow }) get repositories(): readonly SettingsRepository[] {
    return this.sources.repositories()
  }
  /** The machines that can answer: in a project, those with a checkout of it. */
  @lazy({ equals: compareShallow }) get machines(): readonly SkillsMachine[] {
    const machines = this.sources.machines()
    if (this.repoId === undefined) return machines
    const repository = this.repositories.find((row) => row.repoId === this.repoId)
    const holders = new Set<string | null>(repository?.checkouts.map((c) => c.machineId))
    return machines.filter((machine) => holders.has(machine.id))
  }
  @lazy get machine(): SkillsMachine | undefined {
    return (
      this.machines.find((machine) => machine.id === this.pickedMachineId) ??
      this.machines.find((machine) => machine.online) ??
      this.machines[0]
    )
  }
  /** What the list was asked for. A new place, or its machine coming online, asks again. */
  @lazy get place(): string | null {
    const machine = this.machine
    return machine ? JSON.stringify([machine.id, machine.online, this.repoId ?? null]) : null
  }

  // What is chosen
  get profiles(): readonly SkillProfile[] {
    return this.skills.profiles
  }
  get defaultProfileId(): string {
    return this.skills.defaultProfileId
  }
  /** The profile the project uses, or the one being edited. */
  @lazy get profile(): SkillProfile | undefined {
    if (this.tab === 'profiles') return this.profiles.find((p) => p.id === this.editingId)
    return this.repoId && projectSkills(this.skills, this.repoId).profile
  }
  @lazy get profileSkills(): ReadonlySet<string> {
    return new Set(this.profile?.skills)
  }
  /** The project's own rules. */
  @lazy({ equals: compareShallow }) get rules(): readonly SkillRule[] {
    return this.repoId ? projectSkills(this.skills, this.repoId).rules : []
  }
  /** How many of the person's projects use a profile. */
  usedBy(profileId: string): number {
    return this.repositories.filter(
      (row) => projectSkills(this.skills, asRepoId(row.repoId)).profile?.id === profileId,
    ).length
  }

  // What is there
  @lazy get shown(): Answer | null {
    return this.answer?.place === this.place ? this.answer : null
  }
  @lazy({ equals: compareShallow }) get agents(): readonly SkillsAgent[] {
    return this.shown?.agents ?? []
  }
  @lazy({ equals: compareShallow }) get unswitchable(): readonly SkillsAgent[] {
    return this.agents.filter((agent) => !agent.switchable)
  }
  @lazy get foundByName(): ReadonlyMap<string, readonly SkillWire[]> {
    const byName = new Map<string, SkillWire[]>()
    for (const skill of this.shown?.skills ?? []) {
      const same = byName.get(skill.name)
      if (same) same.push(skill)
      else byName.set(skill.name, [skill])
    }
    return byName
  }
  @lazy({ equals: compareShallow }) get switchable(): readonly SkillsAgent[] {
    return this.agents.filter((agent) => agent.switchable)
  }
  /** Every skill found, and those only a rule or the edited profile names. */
  @lazy({ equals: compareShallow }) private get names(): readonly string[] {
    if (!this.shown || !this.hasTarget) return []
    const chosen =
      this.tab === 'profiles' ? this.profileSkills : this.rules.map((rule) => rule.skill)
    return [...new Set([...this.foundByName.keys(), ...chosen])].sort((a, b) => a.localeCompare(b))
  }
  /** Rows hold no state of their own, so a new list of names may make new ones. */
  @lazy get rows(): readonly SkillRow[] {
    const rows = this.names.map((name) => new SkillRow(name, this))
    return this.tab === 'profiles' ? rows.filter((row) => row.fitsProfile) : rows
  }
  /** By origin: the project's, the person's own, each plugin's, then the rest. */
  @lazy get groups(): readonly SkillGroup[] {
    const byKey = new Map<string, SkillRow[]>()
    for (const row of this.rows) {
      const key = row.plugin === undefined ? row.origin : `plugin ${row.plugin}`
      const same = byKey.get(key)
      if (same) same.push(row)
      else byKey.set(key, [row])
    }
    return [...byKey]
      .map(([key, rows]) => new SkillGroup(key, rows, this))
      .sort(
        (a, b) =>
          ORIGINS.indexOf(a.origin) - ORIGINS.indexOf(b.origin) || a.key.localeCompare(b.key),
      )
  }
  @lazy({ equals: compareShallow }) get matchingGroups(): readonly SkillGroup[] {
    return this.groups.filter((group) => group.matches.length > 0)
  }
  @lazy get narrowed(): boolean {
    return this.onlyOff || this.query.trim() !== ''
  }
  isMatch(row: SkillRow): boolean {
    const query = this.query.trim().toLowerCase()
    return (
      (!this.onlyOff || row.hasOff) &&
      (query === '' ||
        row.name.toLowerCase().includes(query) ||
        row.description.toLowerCase().includes(query))
    )
  }
  @lazy get offCount(): number {
    return this.rows.reduce((count, row) => count + (row.hasOff ? 1 : 0), 0)
  }
  @lazy get truncated(): boolean {
    return this.shown?.truncated === true
  }

  // Changes
  @action show(tab: SkillsTab): void {
    this.tab = tab
    this.query = ''
    this.onlyOff = false
    this.limits.clear()
  }
  @action pickProject(repoId: string): void {
    this.pickedRepoId = asRepoId(repoId)
    this.limits.clear()
  }
  @action pickMachine(machineId: string): void {
    this.pickedMachineId = machineId
    this.limits.clear()
  }
  @action search(query: string): void {
    this.query = query
    this.limits.clear()
  }
  @action setOnlyOff(onlyOff: boolean): void {
    this.onlyOff = onlyOff
    this.limits.clear()
  }
  /**
   * Switch off a skill no folder holds, for every agent in the project. False: no agent could
   * have a skill of that name.
   */
  switchOffByName(text: string): boolean {
    const name = SkillName.safeParse(text.trim().replace(/^\//, ''))
    if (!name.success) return false
    const row = this.rows.find((candidate) => candidate.name === name.data)
    this.saveRules(
      row && !row.missing
        ? row.ruled(this.rules, undefined, false)
        : withSkillRule(this.rules, name.data, undefined, false, true),
    )
    return true
  }
  /** Some skills on or off in the project or the profile shown, in one save. */
  switchRows(rows: readonly SkillRow[], enabled: boolean): void {
    const { profile } = this
    if (this.tab === 'project') {
      this.saveRules(
        rows.reduce<readonly SkillRule[]>(
          (rules, row) => row.ruled(rules, undefined, enabled),
          this.rules,
        ),
      )
    } else if (profile) {
      const names = new Set(profile.skills)
      for (const row of rows) names[enabled ? 'add' : 'delete'](row.name)
      this.saveProfile({ ...profile, skills: [...names].sort() })
    }
  }
  saveRules(rules: readonly SkillRule[]): void {
    if (this.repoId) this.save(withProjectSkills(this.skills, this.repoId, { rules }))
  }
  /** Empty: every skill. */
  useProfile(profileId: string): void {
    if (!this.repoId) return
    this.save(withProjectSkills(this.skills, this.repoId, { profileId: profileId || undefined }))
  }
  /** What future projects start with. The projects there are now keep what they have. */
  setDefaultProfile(profileId: string): void {
    const existing = this.repositories.map((row) => asRepoId(row.repoId))
    this.save(withDefaultProfile(this.skills, profileId, existing))
  }
  /** A new profile, opened for editing. */
  @action createProfile(name: string): void {
    const profile = this.newProfile(name, [])
    this.save({ ...this.skills, profiles: [...this.profiles, profile] })
    this.editProfile(profile.id)
  }
  /** The project's skills as a profile, which the project then uses. */
  saveAsProfile(name: string): void {
    const { repoId } = this
    if (!repoId || !this.shown) return
    const kept = this.rows.filter((row) => !row.missing && row.fitsProfile)
    const tools = this.profile?.tools
    const profile: SkillProfile = {
      ...this.newProfile(
        name,
        kept.filter((row) => row.enabled).map((row) => row.name),
      ),
      ...(tools ? { tools } : {}),
    }
    // The profile now says what the rules for every agent said.
    const said = new Set(kept.map((row) => row.name))
    const rules = this.rules.filter((rule) => rule.harness !== undefined || !said.has(rule.skill))
    const skills = { ...this.skills, profiles: [...this.profiles, profile] }
    this.save(withProjectSkills(skills, repoId, { profileId: profile.id, rules }))
  }
  private newProfile(name: string, skills: string[]): SkillProfile {
    return { id: randomUUID(), name: name.trim().slice(0, 80), skills }
  }
  /** Have these on in every project that uses the profile. */
  addToProfile(id: string, names: readonly string[]): void {
    const profile = this.profiles.find((candidate) => candidate.id === id)
    if (profile)
      this.saveProfile({ ...profile, skills: [...new Set([...profile.skills, ...names])].sort() })
  }
  renameProfile(name: string): void {
    if (this.profile) this.saveProfile({ ...this.profile, name: name.trim().slice(0, 80) })
  }
  /** The MCP servers and plugins the edited profile keeps on; undefined: it leaves them alone. */
  setProfileTools(tools: AgentToolSelection | undefined): void {
    if (!this.profile) return
    const { tools: _, ...rest } = this.profile
    this.saveProfile(tools ? { ...rest, tools } : rest)
  }
  @action editProfile(id: string | undefined): void {
    this.editingId = id
    this.query = ''
    this.limits.clear()
  }
  deleteProfile(id: string): void {
    this.save(withoutProfile(this.skills, id))
  }
  private saveProfile(next: SkillProfile): void {
    const profiles = this.profiles.map((profile) => (profile.id === next.id ? next : profile))
    this.save({ ...this.skills, profiles })
  }
  private save(skills: SkillPreferences): void {
    void this.sources.save(skills)
  }

  /** Ask the machine shown what it has. A newer ask drops an older one's answer. */
  @action async load(): Promise<void> {
    this.asking?.abort()
    this.asking = undefined
    this.error = null
    const { machine, place, repoId } = this
    if (!machine || place === null) {
      this.loading = false
      return
    }
    const asking = new AbortController()
    this.asking = asking
    this.loading = true
    try {
      const answer = await askMachine(
        this.sources.api,
        MACHINE_QUERY_KINDS.skillsList,
        machine.id,
        repoId === undefined ? {} : { repoId },
        { signal: asking.signal },
      )
      runInAction(() => {
        if (this.asking !== asking) return
        this.answer = {
          place,
          agents: answer.agents.flatMap(knownAgent),
          skills: answer.skills,
          truncated: answer.truncated === true,
        }
      })
    } catch (error) {
      runInAction(() => {
        if (this.asking !== asking) return
        this.error =
          (isMachineQueryError(error)
            ? machineQueryReasonText(error, machine.name)
            : error instanceof Error
              ? error.message
              : undefined) ?? 'Podium could not read the skills.'
      })
    } finally {
      runInAction(() => {
        if (this.asking === asking) this.loading = false
      })
    }
  }

  dispose(): void {
    this.asking?.abort()
    this.asking = undefined
    this.add.dispose()
  }
}
