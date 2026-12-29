/**
 * THE CHECKPOINTS OF ONE CHECKOUT (POD-17), for the Git panel and the checkpoints dialog: the
 * files saved at every agent turn, what restoring one would change, and the restore or discard a
 * person confirms.
 *
 * - The list and the diffs are the machine's answers, read on open, on the checkout's signal and
 *   again when a restore is about to be confirmed; nothing is stored.
 * - Nothing is asked of the machine before the person has seen, from an answer read for that
 *   dialog, which files would be deleted and whether an agent is mid-turn. The machine checks all
 *   of it again itself.
 * - How a restore ended is its effect record in the pool (`ports.effect`).
 */
import { lazy } from '@podium/mobx-helpers'
import type { MachineId } from '@podium/model'
import type {
  CheckpointDiffAnswer,
  CheckpointFile,
  CheckpointListAnswer,
  CheckpointRestoreCommandResult,
  CheckpointWire,
} from '@podium/protocol'
import { checkpointRestoreStatus } from '@podium/protocol/command-status'
import { action, observable, observableRef, runInAction, when } from 'mobx'
import { AnswerRefresh, type AnswerSignal } from './answer-refresh'
import type { StatusEntry } from './git-panel'
import type { EffectModel } from './models'
import { answerError, RequestAnswer } from './request-answer'

interface CheckoutArgs {
  root: string
  machineId?: MachineId
}
export interface CheckpointsPorts {
  refreshSignal?: AnswerSignal
  checkpoints(input: CheckoutArgs): Promise<CheckpointListAnswer>
  checkpointDiff(
    input: CheckoutArgs & { checkpoint: string; path?: string },
  ): Promise<CheckpointDiffAnswer>
  restore(
    input: CheckoutArgs & {
      id: string
      checkpoint?: string
      paths?: readonly string[]
      whileWorking?: true
    },
  ): Promise<void>
  /** TRACKED: the record of a restore, once the pool holds it. */
  effect(id: string): EffectModel | undefined
  mintId(): string
  /** A restore ended: the files may have changed. */
  changed(): void
}

/** What a person is about to do. Without `checkpoint` it is a discard of `paths`. */
export interface RestoreAsk {
  readonly checkpoint?: Pick<CheckpointWire, 'id' | 'at'>
  /** Absent: every file. */
  readonly paths?: readonly string[]
  /** The changed file a discard is about. */
  readonly entry?: StatusEntry
  readonly undo?: true
}

/** How many checkpoints show before "Show all". */
export const CHECKPOINTS_SHOWN = 6

export class CheckpointsView {
  readonly list = new RequestAnswer<CheckpointListAnswer>()
  /** What restoring the unfolded checkpoint would change. */
  readonly diff = new RequestAnswer<CheckpointDiffAnswer>()
  /** What the restore in the dialog would change, read for that dialog. */
  readonly asked = new RequestAnswer<{ use: CheckpointListAnswer; diff?: CheckpointDiffAnswer }>()
  readonly patch = new RequestAnswer<string>()
  @observable accessor openId: string | null = null
  @observable accessor showsAll = false
  @observableRef accessor asking: RestoreAsk | null = null
  @observableRef accessor reading: CheckpointFile | null = null
  /** The record of the last restore asked for here, until it is put away. */
  @observable accessor restoreId: string | null = null
  @observableRef private accessor last: RestoreAsk | null = null
  @observable accessor refusal: string | null = null
  private readonly refreshes: AnswerRefresh
  private waiting: AbortController | undefined

  constructor(
    readonly root: string,
    readonly machineId: MachineId | undefined,
    private readonly ports: CheckpointsPorts,
  ) {
    this.refreshes = new AnswerRefresh(() => this.refresh(), ports.refreshSignal)
  }

  private get args(): CheckoutArgs {
    return {
      root: this.root,
      ...(this.machineId === undefined ? {} : { machineId: this.machineId }),
    }
  }

  open(): void {
    this.refreshes.open()
  }

  @action close(): void {
    this.refreshes.close()
    this.waiting?.abort()
    for (const answer of [this.list, this.diff, this.asked, this.patch]) answer.close()
    this.openId = null
    this.asking = null
    this.reading = null
  }

  async refresh(): Promise<void> {
    await Promise.all([
      this.list.load(() => this.ports.checkpoints(this.args)),
      this.openId === null ? undefined : this.loadDiff(this.openId),
    ])
  }

  private async loadDiff(checkpoint: string, clear = false): Promise<void> {
    await this.diff.load(() => this.ports.checkpointDiff({ ...this.args, checkpoint }), clear)
  }

  // The list
  @lazy get checkpoints(): readonly CheckpointWire[] {
    return this.list.answer?.checkpoints ?? []
  }
  @lazy get shown(): readonly CheckpointWire[] {
    return this.showsAll ? this.checkpoints : this.checkpoints.slice(0, CHECKPOINTS_SHOWN)
  }
  @lazy get hiddenCount(): number {
    return this.checkpoints.length - this.shown.length
  }
  @action showAll(): void {
    this.showsAll = true
  }
  @action toggle(id: string): void {
    this.openId = this.openId === id ? null : id
    if (this.openId === null) this.diff.close()
    else void this.loadDiff(id, true)
  }
  /** Why all files cannot be restored at once now, or undefined. */
  @lazy get wholeBlocked(): string | undefined {
    return this.list.answer && wholeRefusal(this.list.answer)
  }

  // One file's patch
  @action read(file: CheckpointFile): void {
    const checkpoint = this.openId
    if (checkpoint === null) return
    this.reading = file
    void this.patch.load(async () => {
      const answer = await this.ports.checkpointDiff({ ...this.args, checkpoint, path: file.path })
      if (answer.gone) throw new Error(GONE)
      return answer.patch ?? ''
    }, true)
  }
  @action stopReading(): void {
    this.reading = null
    this.patch.close()
  }

  // The dialog
  @action ask(ask: RestoreAsk): void {
    this.asking = ask
    this.refusal = null
    const checkpoint = ask.checkpoint?.id
    void this.asked.load(async () => {
      const [use, diff] = await Promise.all([
        this.ports.checkpoints(this.args),
        checkpoint === undefined
          ? undefined
          : this.ports.checkpointDiff({ ...this.args, checkpoint }),
      ])
      return { use, ...(diff ? { diff } : {}) }
    }, true)
  }
  @action cancel(): void {
    this.asking = null
    this.asked.close()
  }
  /** The files the restore would change, of those the machine named. */
  @lazy private get askedFiles(): readonly CheckpointFile[] {
    const files = this.asked.answer?.diff?.files ?? []
    const paths = this.asking?.paths
    return paths ? files.filter((file) => paths.includes(file.path)) : files
  }
  /** The files that would be deleted: they were made after the checkpoint, or the commit. */
  @lazy get deletes(): readonly string[] {
    const entry = this.asking?.entry
    if (entry) return isNew(entry) || entry.renamedFrom ? [entry.path] : []
    return this.askedFiles.filter((file) => file.status === 'D').map((file) => file.path)
  }
  /** The machine named only so many files, all of them deletions: there may be more. */
  @lazy get deletesMore(): boolean {
    const diff = this.asked.answer?.diff
    return (
      diff !== undefined &&
      diff.total > diff.files.length &&
      diff.files.every((file) => file.status === 'D')
    )
  }
  /** How many files a restore of every file would change. */
  @lazy get changes(): number | undefined {
    return this.asked.answer?.diff?.total
  }
  /** An agent is mid-turn, and only single files are asked for: the person decides. */
  @lazy get warnsWorking(): boolean {
    return this.asking?.paths !== undefined && this.asked.answer?.use.working === true
  }
  /** Why the restore in the dialog cannot go ahead, or undefined. */
  @lazy get blocked(): string | undefined {
    const ask = this.asking
    const answer = this.asked.answer
    if (this.asked.error) return this.asked.error
    if (!ask || !answer) return undefined
    if (answer.diff?.gone) return GONE
    if (ask.paths === undefined) {
      const refusal = wholeRefusal(answer.use)
      if (refusal) return refusal
    } else if (ask.checkpoint === undefined && answer.use.merging) return MERGING
    if (answer.diff?.total === 0) return 'The files are already like that.'
    return undefined
  }
  @lazy get canConfirm(): boolean {
    return this.asked.answer !== undefined && !this.asked.loading && this.blocked === undefined
  }

  @action async confirm(): Promise<void> {
    const ask = this.asking
    if (!ask || !this.canConfirm) return
    const whileWorking = this.warnsWorking
    const id = this.ports.mintId()
    this.cancel()
    this.last = ask
    this.restoreId = id
    this.waiting?.abort()
    const waiting = new AbortController()
    this.waiting = waiting
    try {
      await this.ports.restore({
        ...this.args,
        id,
        ...(ask.checkpoint ? { checkpoint: ask.checkpoint.id } : {}),
        ...(ask.paths ? { paths: ask.paths } : {}),
        ...(whileWorking ? { whileWorking } : {}),
      })
    } catch (error) {
      runInAction(() => {
        if (this.restoreId !== id) return
        this.restoreId = null
        this.refusal = answerError(error)
      })
      return
    }
    try {
      await when(() => this.ports.effect(id)?.inFlight === false, { signal: waiting.signal })
    } catch {
      return // The panel closed, or another restore was asked for.
    }
    this.ports.changed()
    this.refreshes.refresh()
  }

  // How the last one ended
  @lazy get restore(): EffectModel | undefined {
    return this.restoreId === null ? undefined : this.ports.effect(this.restoreId)
  }
  /** One restore at a time: the next waits until this one has ended. */
  @lazy get busy(): boolean {
    return this.restoreId !== null && this.restore?.inFlight !== false
  }
  /** The files the last one left alone, each with why: a success's own text gives only a count. */
  @lazy get keptLines(): readonly string[] {
    const record = this.restore
    if (record?.status !== 'succeeded') return []
    const result = record.result as Partial<CheckpointRestoreCommandResult> | null | undefined
    const named = result?.kept?.length ?? 0
    const more = (result?.keptTotal ?? named) - named
    return [
      ...((result && checkpointRestoreStatus.detail?.(result)) ?? []),
      ...(more > 0 ? [`and ${more} more`] : []),
    ]
  }
  /** The restore that takes the last one back, once it changed files. */
  @lazy get undo(): RestoreAsk | undefined {
    const record = this.restore
    if (!record || record.inFlight) return undefined
    const result = record.result as Partial<CheckpointRestoreCommandResult> | null | undefined
    if (!result?.undo || (record.status === 'succeeded' && !result.total)) return undefined
    return {
      checkpoint: { id: result.undo, at: new Date(Number(result.undo.slice(0, 13))).toISOString() },
      ...(this.last?.paths ? { paths: this.last.paths } : {}),
      undo: true,
    }
  }
  @action putAway(): void {
    this.restoreId = null
    this.refusal = null
  }
}

const GONE = 'This checkpoint is no longer kept. Pick a newer one.'
const MERGING = 'A merge or rebase is unfinished in this folder. Finish or abort it first.'

function wholeRefusal(use: CheckpointListAnswer): string | undefined {
  if (use.shared === 'main-checkout')
    return 'This is the repository’s main folder, which other sessions share. Restore single files instead.'
  if (use.shared) return 'Other sessions work in this folder too. Restore single files instead.'
  if (use.merging) return MERGING
  if (use.working) return 'An agent is in the middle of a turn. Wait for it to finish or stop it.'
  return undefined
}

/** A file the last commit does not have. */
export const isNew = (entry: StatusEntry): boolean => entry.untracked || entry.x === 'A'

/** The discard of one changed file; both names of a renamed one. */
export const discardOf = (entry: StatusEntry): RestoreAsk => ({
  entry,
  paths: [...(entry.renamedFrom ? [entry.renamedFrom] : []), entry.path],
})

/** What a checkpoint is, in words. */
export function checkpointLabel({ reason, approximate }: CheckpointWire): string {
  switch (reason) {
    case 'turn-start':
      return approximate ? 'Just after a turn began' : 'Before a turn'
    case 'before-restore':
      return 'Before a restore'
    case 'before-discard':
      return 'Before a discard'
    default:
      return 'After a turn'
  }
}
