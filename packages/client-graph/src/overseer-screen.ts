/**
 * THE OVERSEER'S PLACE (POD-165, docs/design/POD-149-overseer.md §6): what it watches, its log,
 * what waits for its person, and what the person says to it.
 *
 * DATA. One run is one time away. The runs (`overseerRun.ofOwner`) and the shown run's entries
 * (`overseerEntry.ofRun`) are on the device only while something reads them. The state is the
 * person's own preference and the newest run, nothing stored for the screen.
 *
 * WRITES. `overseer.write` and `overseer.answerItem` go out as the person's commands and never end
 * away mode; leaving and coming back are edits of the person's preferences. The policy of one time
 * away is written in the SAME edit that turns it on.
 */
import { sessionHasTerminal } from '@podium/client-core/values'
import { lazy, now } from '@podium/mobx-helpers'
import type {
  AwayChoice,
  AwayPolicy,
  AwayPromptKind,
  OverseerEntryWire,
  OverseerRunWire,
} from '@podium/model/browser'
import {
  AWAY_PROMPT_KINDS,
  offerPromptId,
  type SeatSessionFacts,
  sessionWorkingFact,
} from '@podium/model/browser'
import { type SyncSubmitTransport, submitNow } from '@podium/protocol'
import { action, compareShallow, observable, observableRef, runInAction } from 'mobx'
import { here } from './lookup'
import type { PendingInteractionModel } from './message-models'
import type { IssueModel, OverseerEntryModel, OverseerRunModel, SessionModel } from './models'
import { pendingInteractionCard } from './notice-card'
import { awayLabel } from './overseer-copy'
import { myPreferences } from './per-user-records'
import type { MobxPool } from './pool'
import type { LoaderInstance } from './shared/source'
import type { SubscriptionModel } from './workflow-models'
import { mySubscriptions } from './workflow-views'
import { someoneElses } from './worklist/view-model'

const MINUTE_MS = 60_000
/** How long after the return the screen still opens on "welcome back". */
export const WELCOME_BACK_MS = 12 * 60 * MINUTE_MS

export type OverseerState = 'present' | 'away' | 'back'
export type OverseerLogFilter = 'all' | 'moved' | 'decided' | 'noted'
export const OVERSEER_LOG_FILTERS: readonly OverseerLogFilter[] = [
  'all',
  'moved',
  'decided',
  'noted',
]

export type OverseerPool = Pick<
  MobxPool,
  'tables' | 'model' | 'collections' | 'sources' | 'sessionObject' | 'queries'
>

export function overseerRunsOf(ownerUserId: string): LoaderInstance {
  return { collection: 'overseerRun.ofOwner', args: { ownerUserId }, part: 'main' }
}
export function overseerEntriesOf(runId: string): LoaderInstance {
  return { collection: 'overseerEntry.ofRun', args: { runId }, part: 'main' }
}

/** TRACKED, and the hold: my runs, newest first. */
function runsOf(pool: OverseerPool, ownerUserId: string): OverseerRunModel[] {
  void pool.collections.held(overseerRunsOf(ownerUserId))
  const out: OverseerRunModel[] = []
  for (const [id, row] of pool.tables.overseerRun?.entries() ?? []) {
    if ((row as OverseerRunWire).ownerUserId !== ownerUserId) continue
    const run = here(pool.model('overseerRun', id))
    if (run !== undefined) out.push(run)
  }
  return out.sort(
    (a, b) => b.startedAt.localeCompare(a.startedAt) || b.runId.localeCompare(a.runId),
  )
}

/** TRACKED, and the hold: one run's entries, oldest first. */
function entriesOf(pool: OverseerPool, runId: string): OverseerEntryModel[] {
  void pool.collections.held(overseerEntriesOf(runId))
  const out: OverseerEntryModel[] = []
  for (const [id, row] of pool.tables.overseerEntry?.entries() ?? []) {
    if ((row as OverseerEntryWire).runId !== runId) continue
    const entry = here(pool.model('overseerEntry', id))
    if (entry !== undefined) out.push(entry)
  }
  return out.sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.entryId.localeCompare(b.entryId),
  )
}

/**
 * WHAT NEEDS THE PERSON, for a list of such things: the open run's blocked entries, each opening
 * the Overseer's page at that entry. Held ones wait without asking. `listed` are the prompts the
 * list shows already.
 */
export function overseerNeeds(
  pool: OverseerPool,
  ownerUserId: string,
  listed: ReadonlySet<string>,
): readonly OverseerEntryModel[] {
  const run = runsOf(pool, ownerUserId)[0]
  if (run === undefined || !run.open) return []
  return entriesOf(pool, run.runId).filter(
    (entry) =>
      entry.kind === 'blocked' &&
      entry.waits &&
      (entry.promptId === undefined || !listed.has(entry.promptId)),
  )
}

/** The open prompts of one session, and its offer: the ids an entry's `promptId` names. */
export function openPromptIds(pool: MobxPool, sessionId: string): readonly string[] {
  const ids = askedIn(pool, sessionId).map((ask) => ask.id)
  const offer = pool.sessionObject(sessionId).offer
  return offer ? [...ids, offerPromptId(sessionId, offer.createdAt)] : ids
}

function askedIn(pool: MobxPool, sessionId: string): PendingInteractionModel[] {
  const index = here(pool.row('noticeSession', sessionId))
  return (index?.interactions ?? []).flatMap((id) => {
    const ask = here(pool.model('pendingInteraction', id))
    return ask?.status === 'asked' ? [ask] : []
  })
}

/**
 * The open prompts of my agents that Podium cannot answer, the oldest first: nobody but me can,
 * and only in the session, so they stay held for a whole time away.
 */
export function promptsOnlyInSession(pool: MobxPool): readonly PendingInteractionModel[] {
  return pool
    .sessionsWithOpenInteractions()
    .filter((id) => {
      const session = pool.sessionObject(id)
      return session.exists && !session.archived && !session.role && !someoneElses(pool, session)
    })
    .flatMap((id) => askedIn(pool, id).filter((ask) => ask.onlyInSession))
    .sort((a, b) => a.askedAt.localeCompare(b.askedAt) || a.id.localeCompare(b.id))
}

/** A turn runs, or its subagents do. Its machine being away does not make an idle session work. */
const turnRuns = (session: SessionModel): boolean =>
  sessionWorkingFact(session as unknown as SeatSessionFacts, false) ||
  session.agentState?.awaitingSubagents === true

/** What the person chooses while leaving, for this time only. */
export class LeavingDraft {
  @observable accessor instructions = ''
  /** `HH:MM` on the person's clock; empty: until they are back. */
  @observable accessor until = ''
  @observableRef accessor policy: AwayPolicy
  constructor(private readonly lasting: AwayPolicy) {
    this.policy = lasting
  }
  @action choose(kind: AwayPromptKind, choice: AwayChoice): void {
    this.policy = { ...this.policy, [kind]: choice }
  }
  @action setInstructions(text: string): void {
    this.instructions = text
  }
  @action setUntil(time: string): void {
    this.until = time
  }
  /** The kinds that differ from the lasting policy. */
  @lazy get changed(): Partial<AwayPolicy> {
    return Object.fromEntries(
      AWAY_PROMPT_KINDS.filter((kind) => this.policy[kind] !== this.lasting[kind]).map((kind) => [
        kind,
        this.policy[kind],
      ]),
    )
  }
}

/** The next time the clock shows `time`, or undefined for none. */
export function nextTimeAt(time: string, nowMs: number): string | undefined {
  const parts = /^(\d{2}):(\d{2})$/.exec(time)
  if (parts === null) return undefined
  const at = new Date(nowMs)
  at.setHours(Number(parts[1]), Number(parts[2]), 0, 0)
  if (at.getTime() <= nowMs) at.setDate(at.getDate() + 1)
  return at.toISOString()
}

/** `away.thisTime.until` (POD-164): when away mode ends by itself, or undefined. */
export function awayUntilOf(pool: Pick<MobxPool, 'tables' | 'model'>): string | undefined {
  const away = myPreferences(pool)?.away
  return (away?.enabled && away.thisTime.until) || undefined
}

/** The quiet words of the Overseer's row; null while the person is here. */
export function overseerStatus(pool: Pick<MobxPool, 'tables' | 'model'>): string | null {
  return myPreferences(pool)?.away.enabled === true ? awayLabel(awayUntilOf(pool)) : null
}

// side-state: declaration: always empty; the row has no list beside it
const NONE_LISTED: ReadonlySet<string> = new Set()
/**
 * Something is blocked on the person. Read only while away: nobody present loads the runs for a row.
 *
 * FOR THE PHONE'S ROW ONLY: no phone screen shows the shared list (`needsYou(pool)`,
 * worklist/needs-you.ts), which has these items and is what the web app shows. Remove this with
 * the row's words once one does, or the person sees the same item twice.
 */
export function overseerBlocked(pool: MobxPool): boolean {
  const mine = myPreferences(pool)
  return mine?.away.enabled === true && overseerNeeds(pool, mine.id, NONE_LISTED).length > 0
}

export interface OverseerScreenDeps {
  readonly pool: OverseerPool
  readonly transport: SyncSubmitTransport
  readonly setPreferences: (values: Readonly<Record<string, unknown>>) => Promise<void>
}

export class OverseerScreen {
  @observable accessor filter: OverseerLogFilter = 'all'
  /** An earlier run the person opened; null: the newest. */
  @observable accessor chosenRunId: string | null = null
  /** The right side of a run that is over: its handover, or its whole log. */
  @observable accessor showLog = false
  /** The entry the page was opened at. */
  @observable accessor focusedId: string | null = null
  /** The waiting item the person opened; null: none, undefined: they chose nothing yet. */
  @observable accessor chosenItemId: string | null | undefined = undefined
  @observable accessor message = ''
  /** What became of the last message. */
  @observable accessor messageKept = false
  @observableRef accessor leaving: LeavingDraft | null = null
  /** What is in flight: `write`, `away` or an entry's id. */
  @observable accessor pending: string | null = null
  @observable accessor problem: { readonly about: string; readonly message: string } | null = null

  constructor(
    private readonly deps: OverseerScreenDeps,
    readonly ownerUserId: string,
  ) {}

  @lazy get away(): boolean {
    return myPreferences(this.deps.pool)?.away.enabled === true
  }
  @lazy get until(): string | undefined {
    return awayUntilOf(this.deps.pool)
  }
  @lazy get standingInstructions(): string {
    return myPreferences(this.deps.pool)?.away.instructions ?? ''
  }
  @lazy get note(): string {
    return myPreferences(this.deps.pool)?.away.note ?? ''
  }
  @lazy get policy(): AwayPolicy | undefined {
    return myPreferences(this.deps.pool)?.away.policy
  }

  @lazy get held(): boolean {
    return this.deps.pool.collections.held(overseerRunsOf(this.ownerUserId))
  }
  @lazy({ equals: compareShallow }) get runs(): readonly OverseerRunModel[] {
    return runsOf(this.deps.pool, this.ownerUserId)
  }
  /** The run the page shows. While away that is the open one, which may not be there yet. */
  @lazy get run(): OverseerRunModel | undefined {
    const newest = this.runs[0]
    if (this.away) return newest?.open ? newest : undefined
    return this.runs.find((run) => run.runId === this.chosenRunId) ?? newest
  }
  /** The runs that are over, for "Earlier". */
  @lazy({ equals: compareShallow }) get earlier(): readonly OverseerRunModel[] {
    return this.runs.filter((run) => !run.open)
  }

  @lazy get state(): OverseerState {
    if (this.away) return 'away'
    const newest = this.runs[0]
    if (newest === undefined) return 'present'
    if (newest.endedAt === undefined) return 'back'
    return now(MINUTE_MS) - Date.parse(newest.endedAt) < WELCOME_BACK_MS ? 'back' : 'present'
  }
  /** Back, and the overseer still writes its handover. */
  @lazy get writingHandover(): boolean {
    return !this.away && this.run !== undefined && this.run.open && !this.run.handover
  }

  @lazy get entriesHeld(): boolean {
    const run = this.run
    return run === undefined || this.deps.pool.collections.held(overseerEntriesOf(run.runId))
  }
  @lazy({ equals: compareShallow }) get entries(): readonly OverseerEntryModel[] {
    return this.run === undefined ? [] : entriesOf(this.deps.pool, this.run.runId)
  }
  @lazy({ equals: compareShallow }) get log(): readonly OverseerEntryModel[] {
    return this.filter === 'all' ? this.entries : this.ofKind(this.filter)
  }
  ofKind(kind: OverseerEntryModel['kind']): readonly OverseerEntryModel[] {
    return this.entries.filter((entry) => entry.kind === kind)
  }
  /** What waits for me: blocked first, then held; the oldest first in each. */
  @lazy({ equals: compareShallow }) get waiting(): readonly OverseerEntryModel[] {
    const open = this.entries.filter((entry) => entry.waits)
    return [
      ...open.filter((entry) => entry.kind === 'blocked'),
      ...open.filter((entry) => entry.kind === 'held'),
    ]
  }
  /** The one item that is open: the chosen one, else the first blocked. */
  @lazy get openItemId(): string | null {
    if (this.chosenItemId !== undefined) return this.chosenItemId
    const first = this.waiting[0]
    return first?.kind === 'blocked' ? first.entryId : null
  }
  /** The entry the page was opened at, once it waits for the person no more. */
  @lazy get focusedSettled(): OverseerEntryModel | undefined {
    const entry = this.entries.find((one) => one.entryId === this.focusedId)
    return entry?.waits === false ? entry : undefined
  }
  /** Said before the person leaves: what they alone can answer, each in its own session. */
  @lazy({ equals: compareShallow }) get onlyInSession(): readonly PendingInteractionModel[] {
    return promptsOnlyInSession(this.deps.pool as MobxPool)
  }
  /** The session a prompt is in. */
  sessionOf(ask: PendingInteractionModel): SessionModel {
    return this.deps.pool.sessionObject(ask.sessionId)
  }
  /** Its session's terminal is where a prompt is answered, by the rule of the chat's own card. */
  inTerminal(ask: PendingInteractionModel): boolean {
    return (
      pendingInteractionCard(ask).inTerminal === true && sessionHasTerminal(this.sessionOf(ask))
    )
  }
  /** The same for an item that waits here. */
  entryInTerminal(entry: OverseerEntryModel): boolean {
    if (!entry.onlyInSession || entry.promptId === undefined) return false
    const ask = here(this.deps.pool.model('pendingInteraction', entry.promptId))
    return ask !== undefined && this.inTerminal(ask)
  }
  /** The overseer's last words about how things stand. */
  @lazy get latest(): OverseerEntryModel | undefined {
    return this.entries.findLast((entry) => entry.kind === 'noted' || entry.kind === 'said')
  }

  /**
   * My running agents, idle ones too: on my tasks or on none. The device always holds every running
   * session (`session.live`); a parked one only while some view reads it, so none is listed.
   * On a closed task only one that works: an idle one there has nothing left to look after.
   *
   * A session on this device carries no owner, so another member's agent on no task is listed too.
   * The server knows (`overseer.agents`), but as a one-off answer: this list is live and works
   * offline, and would have to ask again for every session that starts.
   */
  @lazy({ equals: compareShallow }) get agents(): readonly SessionModel[] {
    const out: SessionModel[] = []
    const { pool } = this.deps
    for (const id of pool.queries.ids({ kind: 'headerSessions' })) {
      const session = pool.sessionObject(id)
      if (!session.onRoster || !session.open) continue
      if (session.issueId) {
        const task = this.taskOf(session)
        if (!task?.inPersonalSet) continue
        if (task.finished && !turnRuns(session)) continue
      }
      out.push(session)
    }
    return out.sort((a, b) => Number(b.attention) - Number(a.attention) || a.id.localeCompare(b.id))
  }
  /** The task an agent works on, as its row names it. */
  taskRefOf(session: SessionModel): string {
    return this.taskOf(session)?.displayRef ?? ''
  }
  /** Reading it loads the task when the device does not hold it; undefined until then. */
  private taskOf(session: SessionModel): IssueModel | undefined {
    const found = session.issueId ? this.deps.pool.model('issue', session.issueId) : undefined
    return found && here(found)
  }
  /** The monitors of the shown run's overseer. */
  @lazy({ equals: compareShallow }) get monitors(): readonly SubscriptionModel[] {
    const sessionId = this.run?.sessionId
    if (sessionId === undefined) return []
    return mySubscriptions(this.deps.pool as MobxPool, this.ownerUserId).filter(
      (sub) => sub.subscriberKind === 'session' && sub.subscriberId === sessionId,
    )
  }

  @action setFilter(filter: OverseerLogFilter): void {
    this.filter = filter
  }
  @action chooseRun(runId: string | null): void {
    this.chosenRunId = runId
    this.showLog = false
  }
  @action setShowLog(show: boolean): void {
    this.showLog = show
  }
  @action setMessage(text: string): void {
    this.message = text
    this.messageKept = false
  }
  /** Open at one entry: its run is the open one, and the whole log is in view. */
  @action focus(entryId: string | null): void {
    this.focusedId = entryId
    if (entryId !== null) {
      this.chosenItemId = entryId
      this.filter = 'all'
      this.chosenRunId = null
    }
  }

  @action toggleItem(entryId: string): void {
    this.chosenItemId = this.openItemId === entryId ? null : entryId
  }

  @action startLeaving(): void {
    if (this.policy !== undefined) this.leaving = new LeavingDraft(this.policy)
  }
  @action cancelLeaving(): void {
    this.leaving = null
  }

  async leave(): Promise<void> {
    const draft = this.leaving
    if (draft === null) return
    const until = nextTimeAt(draft.until, Date.now())
    const done = await this.act('away', () =>
      this.deps.setPreferences({
        'away.enabled': true,
        'away.thisTime.policy': draft.changed,
        'away.thisTime.instructions': draft.instructions.trim(),
        // Always, also with no end: leaving again before the server's next look has cleared the
        // last time's end would keep it, already past, and end this time away at once.
        'away.thisTime.until': until ?? '',
      }),
    )
    runInAction(() => {
      if (!done || this.leaving !== draft) return
      this.leaving = null
      this.chosenRunId = null
      this.filter = 'all'
    })
  }
  async comeBack(): Promise<void> {
    await this.act('away', () => this.deps.setPreferences({ 'away.enabled': false }))
  }

  /** Say something to the overseer; with none there it is kept for the next. */
  async write(): Promise<void> {
    const text = this.message.trim()
    if (text === '') return
    let kept = false
    const done = await this.act('write', async () => {
      const answer = (await submitNow(this.deps.transport, 'overseer.write', { text })) as {
        readonly outcome?: string
      }
      kept = answer?.outcome === 'kept'
    })
    runInAction(() => {
      if (!done || this.message.trim() !== text) return
      this.message = ''
      this.messageKept = kept
    })
  }
  /** Answer an item; away mode stays as it is. Answers whether it was taken. */
  async answer(entry: OverseerEntryModel, answer: string): Promise<boolean> {
    if (answer.trim() === '') return false
    return await this.act(entry.entryId, () =>
      submitNow(this.deps.transport, 'overseer.answerItem', {
        item: entry.entryId,
        answer: answer.trim(),
      }),
    )
  }

  private async act(about: string, work: () => Promise<unknown>): Promise<boolean> {
    if (this.pending !== null) return false
    runInAction(() => {
      this.pending = about
      this.problem = null
    })
    try {
      await work()
      return true
    } catch (cause) {
      runInAction(() => {
        this.problem = { about, message: cause instanceof Error ? cause.message : String(cause) }
      })
      return false
    } finally {
      runInAction(() => {
        this.pending = null
      })
    }
  }
}
