/**
 * THE "ADD SKILLS" TAB'S VIEW MODEL: find a skill, read it, add it, and take it out again.
 *
 * - What a catalogue finds and what a repository holds are request answers (`skills.search`,
 *   `skills.preview`), dropped with the page and never stored.
 * - Adding and removing are machine commands (`skill.add`, `skill.remove`); how one ended is read
 *   from its record. What is added is the commit that was looked at.
 */
import { randomUUID } from '@podium/client-core/id'
import {
  askMachine,
  isMachineQueryError,
  machineQueryReasonText,
} from '@podium/client-core/machine-queries'
import type { SettingsRepository } from '@podium/client-graph/settings-repositories'
import { lazy } from '@podium/mobx-helpers'
import { asRepoId, type RepoId, skillRepository } from '@podium/model/browser'
import {
  type FoundSkillWire,
  MACHINE_QUERY_KINDS,
  type PreviewSkillWire,
  type SkillAddInput,
  type SkillCatalogue,
  type SkillCommandResult,
  type SkillHere,
  type SkillPreviewAnswer,
  type SkillRemoveInput,
  type SyncSubmitTransport,
  submitNow,
} from '@podium/protocol'
import { action, observable, observableRef, runInAction } from 'mobx'
import type { SkillRow, SkillsScreen } from './skills-screen'

/** How a command ended, as its record says. */
export interface EndedSkillCommand {
  readonly ok: boolean
  /** Why it fell short, by name. */
  readonly code?: string | undefined
  readonly line: string
  readonly result: SkillCommandResult
}

export interface AddSkillsSources {
  readonly client: SyncSubmitTransport
  /** The record of a command this page made, once it has ended. */
  readonly ended: (id: string, signal: AbortSignal) => Promise<EndedSkillCommand>
}

export const CATALOGUES: readonly { id: SkillCatalogue; name: string }[] = [
  { id: 'skills.sh', name: 'skills.sh' },
  { id: 'skillsmp', name: 'SkillsMP' },
]
/** Public repositories to start from, before anything is searched for. */
export const STARTING_POINTS: readonly { source: string; about: string }[] = [
  { source: 'anthropics/skills', about: 'Documents, slides, spreadsheets and design' },
  { source: 'vercel-labs/agent-skills', about: 'React, web design and deploying' },
  { source: 'obra/superpowers', about: 'Planning, testing and debugging habits' },
  { source: 'supabase/agent-skills', about: 'Supabase and Postgres' },
  { source: 'expo/skills', about: 'Building and shipping Expo apps' },
]

interface Opened {
  readonly source: string
  /** From a public catalogue, so its published checks may be asked for. */
  readonly listed: boolean
  readonly place: string | null
  readonly answer: SkillPreviewAnswer
}
export interface Notice {
  readonly ok: boolean
  readonly line: string
  readonly notes: readonly string[]
  readonly added?: readonly string[]
  /** Added for every project, so a profile keeps them off until they are in it. */
  readonly everywhere?: boolean
}

/** The answer without the skill it opened, unless that is all there is. */
const listOf = (answer: SkillPreviewAnswer): SkillPreviewAnswer => {
  const { opened: _opened, missing: _missing, ...list } = answer
  return answer.skills.length > 1 ? list : answer
}

export class AddSkills {
  @observable accessor catalogue: SkillCatalogue = 'skills.sh'
  @observable accessor text = ''
  /** The project to add to; undefined: every project. */
  @observable accessor repoId: RepoId | undefined = undefined
  @observable accessor busy: 'search' | 'open' | null = null
  @observable accessor error: string | null = null
  @observableRef accessor found: { query: string; skills: readonly FoundSkillWire[] } | null = null
  @observableRef private accessor preview: Opened | null = null
  /** The folders ticked in a repository's list. */
  readonly picked = observable.set<string>()
  /** A command is on its way: what it does, by its line. */
  @observable accessor working: string | null = null
  @observableRef accessor notice: Notice | null = null
  private asking: AbortController | undefined
  private following: AbortController | undefined

  constructor(
    private readonly screen: SkillsScreen,
    private readonly sources: AddSkillsSources,
  ) {}

  /** The project picked, while it is still there. */
  @lazy get repository(): SettingsRepository | undefined {
    return this.screen.repositories.find((row) => row.repoId === this.repoId)
  }
  /** The repository in the box, when it holds one and not words to search for. */
  @lazy get names(): string | undefined {
    return skillRepository(this.text)?.label
  }
  @lazy get canSubmit(): boolean {
    return this.busy === null && this.text.trim().length >= 2 && !!this.screen.machine
  }
  @lazy get opened(): SkillPreviewAnswer | null {
    return this.preview?.answer ?? null
  }
  /** The skill being read. */
  @lazy get skill(): PreviewSkillWire | undefined {
    const folder = this.opened?.opened?.folder
    return this.opened?.skills.find((skill) => skill.folder === folder)
  }
  /** What has the skill's name where it would go. */
  hereOf(skill: PreviewSkillWire): SkillHere | undefined {
    return this.repository ? skill.here?.project : skill.here?.global
  }
  @lazy get pickedSkills(): readonly PreviewSkillWire[] {
    return this.opened?.skills.filter((skill) => this.picked.has(skill.folder)) ?? []
  }

  // Finding
  @action setText(text: string): void {
    this.text = text
  }
  @action setCatalogue(catalogue: SkillCatalogue): void {
    this.catalogue = catalogue
  }
  /** Look again: what is there already depends on the place. */
  @action addTo(repoId: string | undefined): void {
    this.repoId = repoId === undefined ? undefined : asRepoId(repoId)
    this.notice = null
    this.lookAgain()
  }
  lookAgain(): void {
    const { preview } = this
    if (preview && preview.place !== this.screen.place)
      void this.open(preview.source, preview.listed, preview.answer.opened?.folder)
  }
  /** Search for the words in the box, or open the repository it names. */
  async submit(): Promise<void> {
    if (!this.canSubmit) return
    if (this.names !== undefined) return await this.open(this.text.trim(), false)
    const query = this.text.trim().slice(0, 200)
    const { catalogue } = this
    await this.ask('search', async (machineId, signal) => {
      const { skills } = await askMachine(
        this.screen.api,
        MACHINE_QUERY_KINDS.skillsSearch,
        machineId,
        { catalogue, query },
        { signal },
      )
      return () => {
        this.found = { query, skills }
        this.preview = null
      }
    })
  }
  /** Read a repository's list, or one skill in it. */
  async open(source: string, listed: boolean, skill?: string): Promise<void> {
    const { place } = this.screen
    // An address can name one skill; back at its repository's list, the list is what is read again.
    const list = skill === undefined && this.preview?.source === source && !this.opened?.opened
    const repoId = this.repository?.repoId
    await this.ask('open', async (machineId, signal) => {
      const answer = await askMachine(
        this.screen.api,
        MACHINE_QUERY_KINDS.skillsPreview,
        machineId,
        {
          source,
          ...(listed ? { listed } : {}),
          ...(skill === undefined ? {} : { skill }),
          ...(repoId === undefined ? {} : { repoId: asRepoId(repoId) }),
        },
        { signal },
      )
      return () => {
        // Ticks belong to one list.
        if (this.preview?.source !== source) this.picked.clear()
        this.preview = { source, listed, place, answer: list ? listOf(answer) : answer }
      }
    })
  }
  read(skill: PreviewSkillWire): void {
    if (this.preview) void this.open(this.preview.source, this.preview.listed, skill.folder)
  }
  /** From one skill to its repository's list, and from there to what was found. */
  @action back(): void {
    this.asking?.abort()
    this.busy = null
    this.error = null
    this.notice = null
    const { preview } = this
    if (preview?.answer.opened && preview.answer.skills.length > 1) {
      this.preview = { ...preview, answer: listOf(preview.answer) }
    } else {
      this.preview = null
      this.picked.clear()
    }
  }
  @action pick(folder: string, on: boolean): void {
    if (on) this.picked.add(folder)
    else this.picked.delete(folder)
  }

  @action private async ask(
    busy: 'search' | 'open',
    run: (machineId: string, signal: AbortSignal) => Promise<() => void>,
  ): Promise<void> {
    const { machine } = this.screen
    if (!machine) return
    this.asking?.abort()
    const asking = new AbortController()
    this.asking = asking
    this.busy = busy
    this.error = null
    if (busy === 'search') this.notice = null
    try {
      const show = await run(machine.id, asking.signal)
      runInAction(() => {
        if (this.asking === asking) show()
      })
    } catch (error) {
      runInAction(() => {
        if (this.asking !== asking || asking.signal.aborted) return
        this.error =
          (isMachineQueryError(error)
            ? machineQueryReasonText(error, machine.name)
            : error instanceof Error
              ? error.message
              : undefined) ?? 'Podium could not read the answer.'
      })
    } finally {
      runInAction(() => {
        if (this.asking === asking) this.busy = null
      })
    }
  }

  // Changing
  /** Add these skills of the open repository, at the commit it was read at. */
  async add(skills: readonly PreviewSkillWire[], replace: boolean): Promise<void> {
    const { preview } = this
    if (!preview || skills.length === 0) return
    const everywhere = this.repository === undefined
    const input: SkillAddInput = {
      ...(this.repository ? { repoId: asRepoId(this.repository.repoId) } : {}),
      source: preview.source,
      commit: preview.answer.commit,
      folders: skills.map((skill) => skill.folder),
      ...(replace ? { replace } : {}),
    }
    const ended = await this.command(
      'skill.add',
      input,
      skills.length === 1 ? `Adding ${skills[0]?.name}…` : `Adding ${skills.length} skills…`,
    )
    if (!ended) return
    const added = ended.result.added ?? []
    runInAction(() => {
      this.picked.clear()
      if (added.length > 0 && this.notice) this.notice = { ...this.notice, added, everywhere }
    })
    // The list again, now with what is there.
    const { opened } = preview.answer
    if (this.preview === preview) await this.open(preview.source, preview.listed, opened?.folder)
  }
  /** Take out a skill that was added; `changed` when it was edited since and was kept. */
  async remove(row: SkillRow, evenIfChanged: boolean): Promise<'done' | 'changed' | 'failed'> {
    const { name } = row
    const input: SkillRemoveInput = {
      ...(row.origin === 'project' && this.screen.repoId ? { repoId: this.screen.repoId } : {}),
      name: row.folderName ?? row.name,
      ...(evenIfChanged ? { evenIfChanged } : {}),
    }
    const ended = await this.command('skill.remove', input, `Removing ${row.name}…`)
    if (ended?.ok) {
      runInAction(() => {
        if (this.notice) this.notice = { ...this.notice, line: `Removed ${name}` }
      })
      void this.screen.load()
      return 'done'
    }
    return ended?.code === 'changed' ? 'changed' : 'failed'
  }
  /** Look at the repository a skill came from, to update it. */
  @action checkForUpdate(row: SkillRow): void {
    const source = row.added?.source
    if (source === undefined) return
    const repoId = row.origin === 'project' ? this.screen.repoId : undefined
    // Read first: the row is gone once its tab is.
    const folder = row.folderName ?? row.name
    this.preview = null
    this.found = null
    this.notice = null
    this.text = source
    this.repoId = repoId
    this.screen.show('add')
    void this.open(source, false, folder)
  }
  @action dismiss(): void {
    this.notice = null
  }

  @action private async command(
    kind: 'skill.add' | 'skill.remove',
    input: SkillAddInput | SkillRemoveInput,
    line: string,
  ): Promise<EndedSkillCommand | undefined> {
    const { machine } = this.screen
    if (!machine || this.working !== null) return undefined
    this.following = new AbortController()
    const { signal } = this.following
    this.working = line
    this.notice = null
    try {
      const id = `eff_${randomUUID()}`
      await submitNow(
        this.sources.client,
        'effects.create',
        { id, kind, target: { kind: 'machine', id: machine.id }, input },
        { action: kind === 'skill.add' ? 'add the skills' : 'remove the skill' },
      )
      const ended = await this.sources.ended(id, signal)
      runInAction(() => {
        const { added, kept, notes = [], error } = ended.result
        this.notice = {
          ok: ended.ok,
          line: ended.line,
          notes: [
            ...(!ended.ok && added?.length ? [`Added: ${added.join(', ')}`] : []),
            ...(kept?.length ? [`Not replaced: ${kept.join(', ')}`] : []),
            ...notes,
            ...(error ? [error] : []),
          ],
        }
      })
      return ended
    } catch (error) {
      if (signal.aborted) return undefined
      runInAction(() => {
        this.notice = {
          ok: false,
          line: error instanceof Error ? error.message : 'The machine did not get the request.',
          notes: [],
        }
      })
      return undefined
    } finally {
      runInAction(() => {
        this.working = null
      })
    }
  }

  dispose(): void {
    this.asking?.abort()
    this.following?.abort()
  }
}
