/**
 * WHETHER A PROJECT'S RULES FILES AGREE, for the Projects page. The files are a request answer
 * (`project-rules.list`) for one checkout on one machine, asked when the page opens and never
 * stored. The judging and the fix are pure (`@podium/model` `settings/project-rules.ts`); a fix is
 * written with `files.write`, against the file as it was when it was previewed.
 */
import {
  askMachine,
  isMachineQueryError,
  type MachineQueryApi,
  machineQueryReasonText,
} from '@podium/client-core/machine-queries'
import type { SettingsRepository } from '@podium/client-graph/settings-repositories'
import { companion, lazy } from '@podium/mobx-helpers'
import {
  asRepoId,
  compareRules,
  fileWithRule,
  fixRules,
  learnedRuleEdit,
  RULE_PROPOSALS,
  type RulesChoice,
  type RulesComparison,
  type RulesEdit,
  type RulesFileState,
  type RulesSection,
} from '@podium/model/browser'
import { MACHINE_QUERY_KINDS, type QueryAnswer } from '@podium/protocol'
import {
  action,
  compareShallow,
  compareStructural,
  observable,
  observableRef,
  runInAction,
} from 'mobx'
import {
  type Correction,
  type CorrectionsApi,
  type CorrectionsSetting,
  PersonCorrections,
} from './corrections'

type RulesAnswer = QueryAnswer<typeof MACHINE_QUERY_KINDS.projectRulesList>

/** The slice of the server's router this page calls. */
export interface RulesApi extends MachineQueryApi {
  readonly files: {
    readonly write: {
      mutate(input: {
        machineId: string
        root: string
        path: string
        content: string
        baseHash: string
      }): Promise<{ ok: boolean; conflict?: boolean; error?: string }>
    }
  }
}

/** No file has this base, so one that has appeared since the preview is a conflict. */
const NO_FILE = 'none'
/** Projects asked about at once when the page opens. */
const ASKED_AT_ONCE = 4

interface Checked {
  readonly machineId: string
  readonly machineName: string
  readonly at: Date
  readonly found: RulesAnswer
}

export interface RulesMachine {
  readonly id: string
  readonly name: string
  readonly online: boolean
}

/** One change being previewed. */
export abstract class RulesPreview {
  @observable accessor writing = false
  @observable accessor error: string | null = null

  constructor(
    protected readonly rules: ProjectRules,
    /** What it is about: the files as they were when the preview opened. */
    readonly checked: Checked,
  ) {}
  abstract get edits(): readonly RulesEdit[]
  /** The files it writes that have changes git does not have yet. */
  @lazy({ equals: compareShallow }) get uncommitted(): readonly string[] {
    return this.edits
      .map((edit) => edit.name)
      .filter((name) => this.checked.found.files.some((f) => f.name === name && f.uncommitted))
  }

  /** Write what is shown. True: all of it is written. */
  @action async write(): Promise<boolean> {
    if (this.writing) return false
    this.writing = true
    this.error = null
    const { machineId, machineName, found } = this.checked
    const written: string[] = []
    let problem: string | undefined
    try {
      for (const edit of this.edits) {
        const base = found.files.find((file) => file.name === edit.name)?.baseHash
        const answer = await this.rules.api.files.write.mutate({
          machineId,
          root: found.projectPath,
          path: edit.name,
          content: edit.after,
          baseHash: base ?? NO_FILE,
        })
        if (!answer.ok) {
          problem = answer.conflict
            ? `${edit.name} changed on ${machineName} since this preview, so it was left as it is. Close the preview to see the file as it is now.`
            : `${edit.name} was not written: ${answer.error ?? 'the save failed.'}`
          break
        }
        written.push(edit.name)
      }
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error)
    }
    if (problem !== undefined && written.length > 0)
      problem = `${written.join(' and ')} was written. ${problem}`
    runInAction(() => {
      this.writing = false
      this.error = problem ?? null
    })
    return problem === undefined
  }
}

/** The change that makes one file agree with the shared one. */
export class FixPreview extends RulesPreview {
  readonly choices = observable.map<string, RulesChoice>()

  constructor(
    readonly state: RulesFileState,
    rules: ProjectRules,
    checked: Checked,
    moving?: RulesSection,
  ) {
    super(rules, checked)
    if (moving) this.choices.set(moving.key, 'file')
  }
  @lazy({ equals: compareShallow }) get edits(): readonly RulesEdit[] {
    const { files, agents } = this.checked.found
    return fixRules(files, agents, this.state.name, new Map(this.choices)) ?? []
  }
  choiceFor(section: RulesSection): RulesChoice {
    return this.choices.get(section.key) ?? 'shared'
  }
  @action choose(section: RulesSection, choice: RulesChoice): void {
    this.choices.set(section.key, choice)
  }
}

/** The change that adds a proposed rule (POD-8), in the person's own words if they edit it. */
export class LearnedRulePreview extends RulesPreview {
  @observable accessor text: string

  constructor(
    private readonly correction: Correction,
    rules: ProjectRules,
    checked: Checked,
  ) {
    super(rules, checked)
    this.text = correction.text
  }
  @lazy({ equals: compareStructural }) get edits(): readonly RulesEdit[] {
    const { files, agents } = this.checked.found
    const edit = learnedRuleEdit(files, agents, this.text)
    return edit ? [edit] : []
  }
  @action setText(text: string): void {
    this.text = text
  }
  /** Written, the proposal is settled; if that fails, the page shows why. */
  override async write(): Promise<boolean> {
    if (!(await super.write())) return false
    await this.rules.corrections?.settle(this.correction.id, 'written')
    return true
  }
}

/** One project's rules files, on one of the machines that have it. */
export class ProjectRules {
  @observable accessor pickedMachineId: string | undefined = undefined
  @observable accessor loading = false
  @observable accessor error: string | null = null
  @observableRef private accessor checked: Checked | null = null
  @observableRef accessor preview: RulesPreview | null = null
  private asking: AbortController | undefined
  private askedPlace: string | undefined

  constructor(
    readonly repository: SettingsRepository,
    readonly api: RulesApi,
    /** Waits for its turn among the projects of the page. */
    private readonly inTurn: <T>(ask: () => Promise<T>) => Promise<T> = (ask) => ask(),
    readonly corrections?: PersonCorrections,
  ) {}

  // Where
  @lazy({ equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) })
  get machines(): readonly RulesMachine[] {
    const byId = new Map<string, RulesMachine>()
    // A bare clone has no files to read.
    for (const { bare, machineId, machineName, machineOnline } of this.repository.checkouts)
      if (machineId && !bare)
        byId.set(machineId, {
          id: machineId,
          name: machineName ?? 'Unknown machine',
          online: machineOnline === true,
        })
    return [...byId.values()]
  }
  @lazy get machine(): RulesMachine | undefined {
    return (
      this.machines.find((machine) => machine.id === this.pickedMachineId) ??
      this.machines.find((machine) => machine.online) ??
      this.machines[0]
    )
  }
  /** A new place, or its machine coming online, asks again. */
  @lazy get place(): string {
    return JSON.stringify([this.machine?.id, this.machine?.online])
  }

  // What was found
  @lazy get shown(): Checked | null {
    return this.checked?.machineId === this.machine?.id ? this.checked : null
  }
  @lazy get comparison(): RulesComparison | undefined {
    return this.shown ? compareRules(this.shown.found.files, this.shown.found.agents) : undefined
  }
  @lazy get drifted(): boolean {
    return this.comparison?.verdict === 'drifted'
  }
  /** Whether Podium has a change to offer for a file. */
  canFix(state: RulesFileState): boolean {
    const found = this.shown?.found
    return !!found && fixRules(found.files, found.agents, state.name) !== undefined
  }
  canMove(state: RulesFileState, section: RulesSection): boolean {
    const found = this.shown?.found
    const move = new Map([[section.key, 'file' as const]])
    return !!found && fixRules(found.files, found.agents, state.name, move) !== undefined
  }

  // What the person corrected agents on here
  @lazy({ equals: compareStructural }) private get corrected(): readonly {
    readonly correction: Correction
    /** The file that has this rule already. */
    readonly file: string | undefined
    readonly eligible: boolean
  }[] {
    const files = this.shown?.found.files
    return (this.corrections?.found.answer ?? [])
      .filter((correction) => correction.repoId === this.repository.repoId)
      .map((correction) => {
        const file = files && fileWithRule(files, correction.text)
        return { correction, file, eligible: correction.proposed && !!files && !file }
      })
  }
  /** Rules to propose: none until the files are read, as one of them may have it already. */
  @lazy({ equals: compareShallow }) get proposals(): readonly Correction[] {
    return this.corrected
      .filter(({ eligible }) => eligible)
      .slice(0, RULE_PROPOSALS.openPerProject)
      .map(({ correction }) => correction)
  }
  /** The rest of what was recorded. */
  @lazy({ equals: compareShallow }) get recorded() {
    return this.corrected.filter(({ correction }) => !this.proposals.includes(correction))
  }

  // Actions
  @action pickMachine(id: string): void {
    this.pickedMachineId = id
    this.preview = null
  }
  /** Look at a change; with a section, at that section moving to the shared file. */
  @action open(state: RulesFileState, moving?: RulesSection): void {
    if (this.shown) this.preview = new FixPreview(state, this, this.shown, moving)
  }
  /** Look at what a proposed rule would add. */
  @action propose(correction: Correction): void {
    if (this.shown) this.preview = new LearnedRulePreview(correction, this, this.shown)
  }
  @action close(): void {
    this.preview = null
    void this.load()
  }
  /** Ask, unless this place was asked already. */
  check(): void {
    if (this.askedPlace !== this.place) void this.load()
  }
  /** Ask the machine. A newer ask drops an older one's answer. */
  @action async load(): Promise<void> {
    this.askedPlace = this.place
    this.asking?.abort()
    this.asking = undefined
    this.error = null
    const { machine } = this
    if (!machine?.online) {
      this.loading = false
      this.checked = null
      return
    }
    const asking = new AbortController()
    this.asking = asking
    this.loading = true
    try {
      const found = await this.inTurn(() =>
        askMachine(
          this.api,
          MACHINE_QUERY_KINDS.projectRulesList,
          machine.id,
          { repoId: asRepoId(this.repository.repoId) },
          { signal: asking.signal },
        ),
      )
      runInAction(() => {
        if (this.asking !== asking) return
        this.checked = {
          machineId: machine.id,
          machineName: machine.name,
          at: new Date(),
          found,
        }
      })
    } catch (error) {
      runInAction(() => {
        if (this.asking !== asking) return
        this.checked = null
        this.error = isMachineQueryError(error)
          ? (machineQueryReasonText(error, machine.name) ?? error.message)
          : error instanceof Error
            ? error.message
            : String(error)
      })
    } finally {
      runInAction(() => {
        if (this.asking === asking) this.loading = false
      })
    }
  }
}

/** The projects of the open page, which ask their machines a few at a time. */
export class RulesOfProjects {
  readonly of: (repository: SettingsRepository) => ProjectRules
  private asking = 0
  private readonly waiting: (() => void)[] = []

  readonly corrections: PersonCorrections

  constructor(api: RulesApi & CorrectionsApi, setting: CorrectionsSetting) {
    this.corrections = new PersonCorrections(api, setting)
    this.of = companion(
      (repository: SettingsRepository) =>
        new ProjectRules(repository, api, this.inTurn, this.corrections),
    )
  }
  private readonly inTurn = async <T>(ask: () => Promise<T>): Promise<T> => {
    if (this.asking >= ASKED_AT_ONCE) await new Promise<void>((go) => this.waiting.push(go))
    else this.asking += 1
    try {
      return await ask()
    } finally {
      // The turn goes to the next one that waits.
      const next = this.waiting.shift()
      if (next) next()
      else this.asking -= 1
    }
  }
}
