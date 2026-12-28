/**
 * WHAT THE PERSON CORRECTED THEIR AGENTS ON (POD-8), for the Projects page: a request answer for
 * this person alone (`memory.corrections`), asked when the page opens. One said in enough sessions
 * is proposed as a project rule; `project-rules.ts` previews and writes it.
 */
import { myPreferences } from '@podium/client-graph/per-user-records'
import type { MobxPool } from '@podium/client-graph/pool'
import { answerError, RequestAnswer } from '@podium/client-graph/request-answer'
import { lazy } from '@podium/mobx-helpers'
import { RULE_PROPOSALS } from '@podium/model/browser'
import { type SyncSubmitTransport, submitNow } from '@podium/protocol'
import { action, observable, runInAction } from 'mobx'

export interface Correction {
  readonly id: string
  readonly repoId: string
  readonly text: string
  readonly sessions: readonly { readonly sessionId: string; readonly at: string }[]
  /** Said in enough sessions to be a project rule. */
  readonly proposed: boolean
}

/** The slice of the server's router this calls. */
export interface CorrectionsApi extends SyncSubmitTransport {
  readonly memory: {
    readonly corrections: { query(): Promise<{ corrections: readonly Correction[] }> }
  }
}

/** The person's own setting, for all their projects. */
export interface CorrectionsSetting {
  readonly pool: MobxPool | null
  readonly setPreferences: (values: Readonly<Record<string, unknown>>) => Promise<void>
}

export class PersonCorrections {
  readonly found = new RequestAnswer<readonly Correction[]>()
  /** The one being settled or deleted. */
  @observable accessor pending: string | null = null
  @observable accessor error: string | null = null

  constructor(
    private readonly api: CorrectionsApi,
    private readonly setting: CorrectionsSetting,
  ) {}

  @lazy private get chosen() {
    return this.setting.pool ? myPreferences(this.setting.pool)?.memory : undefined
  }
  /** Corrections are part of memory: off while it is. */
  @lazy get memoryOn(): boolean {
    return this.chosen?.enabled !== false
  }
  @lazy get on(): boolean {
    return this.memoryOn && (this.chosen?.ruleProposals ?? RULE_PROPOSALS.onByDefault)
  }
  async turn(on: boolean): Promise<void> {
    await this.setting.setPreferences({ 'memory.ruleProposals': on })
    await this.load()
  }

  async load(): Promise<void> {
    await this.found.load(async () => (await this.api.memory.corrections.query()).corrections)
  }
  settle(correctionId: string, as: 'written' | 'dismissed'): Promise<boolean> {
    return this.submit('memory.settleCorrection', correctionId, { correctionId, as })
  }
  remove(correctionId: string): Promise<boolean> {
    return this.submit('memory.removeCorrection', correctionId, { correctionId })
  }

  @action private async submit(command: string, id: string, input: object): Promise<boolean> {
    if (this.pending !== null) return false
    this.pending = id
    this.error = null
    let problem: string | null = null
    try {
      await submitNow(this.api, command, input, { action: 'change this correction' })
    } catch (cause) {
      problem = answerError(cause)
    }
    await this.load()
    runInAction(() => {
      this.pending = null
      this.error = problem
    })
    return problem === null
  }
}
