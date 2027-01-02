import { lazy } from '@podium/mobx-helpers'
import {
  isOfferPromptId,
  type NeedsYouReason,
  overseerRowId,
  type SeatRole,
  seatNeedsYouReason,
  sessionStoppedByYou,
} from '@podium/model/browser'
import { compareStructural } from 'mobx'
import { here } from '../lookup'
import type { OverseerEntryModel } from '../models'
import { inboxNoticeIds } from '../notice-inbox'
import { openPromptIds, overseerNeeds } from '../overseer-screen'
import { myPreferences } from '../per-user-records'
import type { MobxPool } from '../pool'
import { worklistGroups } from './groups'
import type { WorklistIssue } from './issue'
import { LOADING, liveCoordinatorOf } from './rollup'
import { someoneElses, worklistView } from './view-model'

/**
 * WHAT NEEDS YOU — the one list every screen reads: the bell, the board, the
 * list, the task page, the flight deck, the top bar and "next one who needs me".
 *
 * THE RULE IS THE SIDEBAR'S (`rollup.ts`, `seat-attention.ts`); nothing here
 * decides it again. An agent asks when its `coordinatedSeat` verdict does; a
 * task asks when its row is `deciding`. This file turns those into entries: who,
 * why, and since when, longest wait first.
 *
 *  - Under a live coordinator only a failed agent, or a prompt only a person can
 *    answer (a decision or needs-a-person task included), reaches you; the rest
 *    is the coordinator's to handle. Once it has ended its agents count normally.
 *    The coordinator itself is nobody's delegate, on whichever task it sits.
 *  - One need is one entry. A task in review whose agent holds the offer is that
 *    agent's entry, not two.
 *  - A decision or needs-a-person task counts by `taskOwnAsks`: unblocked, and
 *    under way itself, inside an epic that is, or with an agent on it. That keeps
 *    its row, so it is nested here even in backlog.
 *  - A task in review counts with or without an offer (`taskReviewAsks`), unless
 *    its agent still works or its offer is snoozed.
 *  - A snoozed agent, a closed task and another member's agent do not count.
 *  - While I am away, what the overseer says is blocked on me is an entry too
 *    (`overseerNeeds`), unless its prompt or offer is an agent's entry already.
 */
export interface NeedsYouEntry {
  /** Stable while the need stands: the agent's id, else the task's, else the overseer item's row id. */
  readonly key: string
  /** The task, or null for an item of the overseer's: that opens in the Overseer's place. */
  readonly issueId: string | null
  /** The agent to open, or null when the task itself is what waits. */
  readonly sessionId: string | null
  /** The overseer's item to open its place at (`pool.model('overseerEntry', key)`). */
  readonly overseerEntryId?: string
  readonly reason: NeedsYouReason
  /** When it began to wait (epoch ms); 0 when unknown, which sorts last and shows no age. */
  readonly sinceMs: number
}

export const NO_NEEDS: readonly NeedsYouEntry[] = Object.freeze([])

/** A usable time, or 0: an unknown start is no age at all, never the longest wait. */
const knownMs = (ms: number | null | undefined): number =>
  ms != null && Number.isFinite(ms) && ms > 0 ? ms : 0

const longestFirst = (a: NeedsYouEntry, b: NeedsYouEntry): number =>
  Number(a.sinceMs === 0) - Number(b.sinceMs === 0) ||
  a.sinceMs - b.sinceMs ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

function merged(parts: readonly (readonly NeedsYouEntry[])[]): readonly NeedsYouEntry[] {
  const filled = parts.filter((part) => part.length > 0)
  if (filled.length === 0) return NO_NEEDS
  if (filled.length === 1) return filled[0]!
  const byKey = new Map<string, NeedsYouEntry>()
  for (const part of filled)
    for (const entry of part) if (!byKey.has(entry.key)) byKey.set(entry.key, entry)
  return [...byKey.values()].sort(longestFirst)
}

function ownEntries(row: WorklistIssue, delegated: boolean): readonly NeedsYouEntry[] {
  if (!row.present || row.ownFacts.state !== 'ready') return NO_NEEDS
  const { pool } = row.worklist
  const inputs = pool.rollupInputs
  const coordinator = liveCoordinatorOf(inputs, row.ownFacts)
  const requests = row.ownFacts.requests === true
  const deciding = delegated ? requests : row.needsDecision
  const decision = delegated ? null : row.ownFacts.decision
  const taskReason: NeedsYouReason =
    decision === 'merge'
      ? 'approve'
      : decision === 'review'
        ? 'review'
        : row.issue.asked?.question
          ? 'answer'
          : 'decide'
  const offerReason: NeedsYouReason = deciding ? taskReason : 'decide'
  const entries: NeedsYouEntry[] = []
  // The task's decision is its agent's offer: one need, whoever holds it.
  let decisionHeld = false
  const add = (id: string, role: SeatRole): void => {
    const verdict = inputs.seat(id)
    if (verdict === LOADING || verdict === undefined) return
    const session = pool.sessionObject(id)
    const seat = role === 'delegate' ? session.delegateSeat : session.coordinatorSeat
    if (!seat.asks || someoneElses(pool, session)) return
    // A snoozed offer holds the review it came with, never the task's own request.
    const holds = session.snoozed
      ? !requests && Boolean(session.offer)
      : verdict.sidebarOrder?.offerOnly === true
    if (deciding && holds && (role !== 'delegate' || session.roleAbove === 'coordinator'))
      decisionHeld = true
    if (session.snoozed) return
    const reason = seatNeedsYouReason(session, seat, session.openInteractions, offerReason)
    if (reason === null) return
    entries.push({
      key: id,
      issueId: row.id,
      sessionId: id,
      reason,
      sinceMs: knownMs(seat.asksSince) || knownMs(session.stateSinceMs),
    })
  }
  const roleOf = (id: string): SeatRole =>
    delegated || (coordinator !== null && id !== coordinator) ? 'delegate' : 'coordinator'
  for (const id of row.rosterIds) add(id, roleOf(id))
  // Exited agents whose failure still stands count where a coordinator ran them.
  if (delegated || coordinator !== null)
    for (const id of row.exceptionSeatIds) if (!row.rosterIds.includes(id)) add(id, 'delegate')
  if (deciding && !decisionHeld)
    entries.push({
      key: row.id,
      issueId: row.id,
      sessionId: null,
      reason: taskReason,
      sinceMs: knownMs(row.decisionAt) || knownMs(row.updatedMs),
    })
  return entries.length === 0 ? NO_NEEDS : entries.sort(longestFirst)
}

/** One row's part of the list, composed over its nested rows as its attention is. */
export class NeedsYouFields {
  constructor(private readonly row: WorklistIssue) {}
  get id(): string {
    return this.row.id
  }
  private nested(read: (fields: NeedsYouFields) => readonly NeedsYouEntry[]) {
    const { row } = this
    if (!row.present) return []
    return row.visibleDescendantIds.flatMap((id) => {
      const child = row.worklist.knownRow(id)
      return child === undefined ? [] : [read(child.needs)]
    })
  }

  /** What this row and the rows nested in it need from you. */
  @lazy({ equals: compareStructural }) get all(): readonly NeedsYouEntry[] {
    const coordinated = this.row.coordinated
    return merged([
      ownEntries(this.row, false),
      ...this.nested((child) => (coordinated ? child.delegated : child.all)),
    ])
  }

  /** The same as a coordinator above it lets through: failures and prompts only a person can answer. */
  @lazy({ equals: compareStructural }) get delegated(): readonly NeedsYouEntry[] {
    return merged([ownEntries(this.row, true), ...this.nested((child) => child.delegated)])
  }

  /** A live coordinator runs a row it is nested in, so ordinary asks are that one's. */
  @lazy get underCoordinator(): boolean {
    const id = this.row.nestParent
    const parent = id === null ? undefined : this.row.worklist.knownRow(id)
    return parent !== undefined && (parent.coordinated || parent.needs.underCoordinator)
  }

  /** What this task needs from you, seen from wherever it is opened. */
  get here(): readonly NeedsYouEntry[] {
    return this.underCoordinator ? this.delegated : this.all
  }

  /** One of its own agents was interrupted by the person and has not run since. */
  @lazy get stoppedByYou(): boolean {
    if (this.row.finished) return false
    return this.row.sessions.some((session) => sessionStoppedByYou(session))
  }
}

export class NeedsYou {
  constructor(private readonly pool: MobxPool) {}

  /** Everything that needs you, longest wait first. Snoozed tasks are left out. */
  @lazy({ equals: compareStructural }) get entries(): readonly NeedsYouEntry[] {
    const groups = worklistGroups(this.pool)
    const parts: (readonly NeedsYouEntry[])[] = []
    const add = (id: string): void => {
      const row = worklistView(this.pool).knownRow(id)
      if (row && !row.issue.deferred) parts.push(row.needs.all)
    }
    for (const id of groups.pinnedRootIds) add(id)
    for (const key of groups.rootOpen.keys()) for (const id of groups.rootOpen.lane(key)) add(id)
    const agents = merged(parts)
    return merged([agents, this.overseers(agents)])
  }

  /**
   * How many of {@link entries} are for these tasks. It reads only the top rows they are nested
   * in, never the whole list: one mission's count costs the same in any workspace (POD-281).
   */
  countIn(issueIds: ReadonlySet<string>): number {
    const view = worklistView(this.pool)
    const tops = new Set<WorklistIssue>()
    for (const id of issueIds) {
      let row = view.knownRow(id)
      for (let up = row?.nestParent; up != null; up = row?.nestParent) row = view.knownRow(up)
      if (row) tops.add(row)
    }
    const parts: (readonly NeedsYouEntry[])[] = []
    for (const row of tops) if (this.lists(row)) parts.push(row.needs.all)
    return merged(parts).filter(({ issueId }) => issueId !== null && issueIds.has(issueId)).length
  }

  /** Whether {@link entries} reads this top row: pinned, or open and not snoozed. */
  private lists({ placed, placement, rank, issue }: WorklistIssue): boolean {
    if (!placed || placement === undefined || rank === undefined || issue.deferred) return false
    return placement.pinned || (!placement.closed && rank.band !== 2)
  }

  /** What the overseer says is blocked on me. Read only while I am away: nobody present loads its runs. */
  private overseers(listed: readonly NeedsYouEntry[]): readonly NeedsYouEntry[] {
    const mine = myPreferences(this.pool)
    if (mine?.away.enabled !== true) return NO_NEEDS
    const prompts = new Set(
      listed.flatMap(({ sessionId }) =>
        sessionId === null ? [] : openPromptIds(this.pool, sessionId),
      ),
    )
    return overseerNeeds(this.pool, mine.id, prompts).map((entry) => ({
      key: entry.id,
      issueId: null,
      sessionId: null,
      overseerEntryId: entry.entryId,
      reason: this.overseerReason(entry),
      sinceMs: knownMs(Date.parse(entry.createdAt)),
    }))
  }

  /** What answers one of its items, in the words an agent's own ask has: an offer or a choice is
   *  decided, a permission or a plan approved, and anything else answered. */
  private overseerReason({ promptId, options }: OverseerEntryModel): NeedsYouReason {
    if (promptId === undefined) return options?.length ? 'decide' : 'answer'
    if (isOfferPromptId(promptId)) return 'decide'
    const ask = here(this.pool.model('pendingInteraction', promptId))
    return ask?.kind === 'permission' || ask?.kind === 'plan-approval' ? 'approve' : 'answer'
  }

  /** The headline number: entries, agents and tasks together. */
  @lazy get count(): number {
    return this.entries.length
  }

  /** The agents alone. */
  @lazy get agentCount(): number {
    return this.entries.filter((entry) => entry.sessionId !== null).length
  }

  /** What one task needs from you, with the tasks nested in it; longest wait first. */
  forTask(issueId: string): readonly NeedsYouEntry[] {
    return worklistView(this.pool).knownRow(issueId)?.needs.here ?? NO_NEEDS
  }

  /** What one agent needs from you on its own task, or undefined. */
  forAgent(sessionId: string): NeedsYouEntry | undefined {
    const issueId = this.pool.sessionObject(sessionId).issueLink
    return issueId === null
      ? undefined
      : this.forTask(issueId).find((entry) => entry.sessionId === sessionId)
  }

  /** The agents that wait on one task, longest wait first: what opening it lands on. */
  waitingAgents(issueId: string): readonly string[] {
    return this.forTask(issueId).flatMap((entry) => entry.sessionId ?? [])
  }

  /**
   * The next one after what is on screen, longest wait first and round again.
   * Undefined when nothing else needs you.
   */
  next(
    current: {
      sessionId?: string | null
      issueId?: string | null
      overseerEntryId?: string | null
    } = {},
  ): NeedsYouEntry | undefined {
    const { entries } = this
    const { overseerEntryId, sessionId, issueId } = current
    let at = overseerEntryId
      ? entries.findIndex((entry) => entry.overseerEntryId === overseerEntryId)
      : entries.findIndex((entry) => entry.sessionId !== null && entry.sessionId === sessionId)
    if (at < 0)
      at = entries.findIndex(
        (entry) => entry.sessionId === null && entry.issueId !== null && entry.issueId === issueId,
      )
    const next = entries[(at + 1) % (entries.length || 1)]
    return at >= 0 && entries.length === 1 ? undefined : next
  }
}

/** The pool's one list of what needs you. */
export function needsYou(pool: MobxPool): NeedsYou {
  return pool.sources.view('worklist.needsYou', () => new NeedsYou(pool))
}

/**
 * My open notices without the one that tells of the overseer's blocked items, for a screen that
 * lists what needs me above them: those items are in that list. It stays while they are not loaded.
 */
export function noticesBesideNeeds(pool: MobxPool): readonly string[] {
  const ids = inboxNoticeIds(pool)
  const mine = ids.length === 0 ? undefined : myPreferences(pool)
  if (mine?.away.enabled !== true) return ids
  return ids.filter((id) => {
    const notice = here(pool.model('inboxNotice', id))
    if (notice?.kind !== 'overseer-blocked' || notice.subjectAnchor === undefined) return true
    return (
      here(pool.model('overseerEntry', overseerRowId(mine.id, notice.subjectAnchor))) === undefined
    )
  })
}

/** Why one task needs you (its longest wait), or null; what a card or a row says. */
export function taskNeedsYou(pool: MobxPool, issueId: string): NeedsYouReason | null {
  return needsYou(pool).forTask(issueId)[0]?.reason ?? null
}

/** Why one agent needs you on its own task, or null. */
export function agentNeedsYou(pool: MobxPool, sessionId: string): NeedsYouReason | null {
  return needsYou(pool).forAgent(sessionId)?.reason ?? null
}

/** Whether an agent's open offer is for the live coordinator above it, not for you. */
export function agentWithCoordinator(pool: MobxPool, sessionId: string): boolean {
  const session = pool.sessionObject(sessionId)
  const issueId = session.issueLink
  const row = issueId === null ? undefined : worklistView(pool).knownRow(issueId)
  if (row === undefined || session.word !== 'needs-you' || session.delegateSeat.asks) return false
  if (row.needs.underCoordinator) return true
  return row.coordinated && row.ownFacts.coordinatorSessionId !== sessionId
}
