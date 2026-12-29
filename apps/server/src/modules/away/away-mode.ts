/**
 * AWAY MODE (POD-121): the person is not there, and nothing may wait for them.
 *
 * It is one personal preference, `away.enabled`. While it is on, ONE JOB per person
 * (`away.watch`, key: the person) looks at their sessions every {@link LOOK_EVERY_MS} and
 *
 * - accepts the recommended option of every open prompt (`recommended.ts`) and of every offer;
 * - keeps one OVERSEER, a session of the person with the role `overseer` and on no task (POD-154),
 *   and tells it which sessions stopped with work left and which prompts nobody could answer. What
 *   to do about them takes judgment, so the agent does it, with the commands `overseer-rules.ts`
 *   names.
 *
 * ONE RUN PER TIME AWAY (`overseer_runs`). The first look opens it and starts its session, with the
 * person's standing instructions and the last run's handover; a session that ends is replaced up
 * to {@link OVERSEER_STARTS} times. What Podium accepts is written to the run's log in the
 * transaction that sends it. Turned off, the overseer has no rights from that moment
 * (`capabilityForSession` reads the preference and the run); the next look asks it for a handover,
 * and closes the run and parks the session when that is written, or after
 * {@link HANDOVER_TAKES_MS} with one written from the log. Then the job ends: nothing runs while
 * away mode is off.
 *
 * WHO ACTED STAYS TRUE. An answer is recorded as `policy`, not as the person's; an accepted offer
 * reaches the agent as a message from {@link AWAY_SENDER}, which says that the person is away. An
 * agent whose rules ask for the person's own word may still refuse it.
 *
 * EVERYTHING IS READ FROM ROWS. What was sent has an id derived from what it answers, so a look
 * that runs twice sends it once. The job's payload holds only what no row says: which stops the
 * overseer was told about.
 */
import { AWAY_SENDER } from '@podium/commands'
import { createLogger } from '@podium/logger'
import {
  IssueIdField,
  isMachinePathWithinRoot,
  isUsageLimitText,
  OVERSEER_ROLE,
  type SessionId,
  SessionIdField,
  type UserId,
  usageLimitStop,
} from '@podium/model'
import type { InteractionAnswer, InteractionAskSpec } from '@podium/protocol'
import type { LedgerWriter } from '@podium/sync'
import { z } from 'zod'
import type { ApiServices } from '../../api-services'
import { derivedEffectId, derivedMessageId, derivedSessionId } from '../../message-ids'
import type { SessionRow, SessionStore } from '../../store'
import type { InteractionRow } from '../../store/interactions'
import type { OverseerRunRow } from '../../store/overseer'
import type { OfferRecord } from '../../store/types'
import { SESSION_ANSWER_KIND } from '../interactions/answer-submit'
import type { JobKindRef, JobRunContext } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { endMonitorsOf } from '../monitors/delivery'
import { spawnThroughLaunchRecord } from '../sessions/launch-submit'
import { AWAY_ACTOR, AWAY_PREFERENCE } from './actor'
import {
  handoverFromLog,
  overseerPrompt,
  RETURNED_BODY,
  reportBody,
  type Waiting,
} from './overseer-text'
import { recommendedAction, recommendedAnswer } from './recommended'

const log = createLogger('server:away')

export { AWAY_PREFERENCE, RETURNED_BODY }

export const LOOK_EVERY_MS = 15_000
/** A stop this short is an agent between two turns. */
export const IDLE_AFTER_MS = 90_000
/** One session is reported at most this often, however often it stops: a nudge that changes
 *  nothing ends in a new stop, and must not become a loop. */
export const REPORT_GAP_MS = 10 * 60_000
/** A stop still there after this long is reported once more. */
export const REPEAT_AFTER_MS = 30 * 60_000
export const REPORTS_PER_SESSION = 20
const SESSIONS_PER_REPORT = 20
/** Bounds the payload (16 KiB); further sessions wait for one of these to end. */
const SESSIONS_REMEMBERED = 80
/** Prompts and offers one look accepts: an accepted offer can wake a parked session, and the ones
 *  saved up over weeks must not all start in the same second. */
const ACCEPTED_PER_LOOK = 5
/** An answer that was not delivered is sent again, after one more minute each time. */
export const ANSWER_ATTEMPTS = 3
const ANSWER_RETRY_MS = 60_000
export const OVERSEER_STARTS = 3
/** How much of the log a replacement is given. */
const LOG_FOR_RESTART = 60
/** A start whose session has no row after this long has failed. */
export const START_TAKES_MS = 5 * 60_000
/** How long a run waits for its handover after the person is back. */
export const HANDOVER_TAKES_MS = 3 * 60_000
/** The person's own words to every overseer. Settings hold it since POD-156; unset, it is empty. */
export const STANDING_INSTRUCTIONS_PREFERENCE = 'away.instructions'

const Report = z.object({
  /** The stop it was told about. */
  stop: z.string().max(256),
  at: z.number().int(),
  count: z.number().int(),
  repeated: z.literal(true).optional(),
})

export const AwayWatch = z.object({
  /**
   * LEGACY(remove-after: 2027-03): the overseer of a watch that was running when runs came
   * (POD-154), a session on a task of its own. It is told of stops and of the person's return as
   * before, and gets no successor; removing it leaves such a session unaware that they are back.
   */
  overseer: z
    .object({
      sessionId: SessionIdField,
      issueId: IssueIdField,
      starts: z.number().int(),
      startedAt: z.number().int(),
    })
    .optional(),
  /** Per session, the last report to the overseer. */
  reports: z.record(Report).default({}),
})
export type AwayWatch = z.infer<typeof AwayWatch>

/** Without a payload (an imported workspace's), the look starts afresh. */
export const AWAY_WATCH_JOB: JobKindRef<AwayWatch | undefined> = Object.freeze({
  kind: 'away.watch',
  lane: 'worker',
  payload: AwayWatch.optional(),
})

/** What the watch needs of the workspace's services beyond the shared ones. */
export interface AwayPorts {
  readonly writer: Pick<LedgerWriter, 'commit'>
}

export const isAway = async (store: SessionStore, userId: UserId): Promise<boolean> =>
  (await store.settings.preferenceFor(userId, AWAY_PREFERENCE)) === true

/** Start watching for a person who is away, in the caller's transaction. A job already there
 *  keeps what it knows: it reads the preference itself. */
export async function watchWhileAway(store: SessionStore, userId: UserId): Promise<void> {
  if (!(await isAway(store, userId))) return
  const job = await store.database.jobs.get(store.workspaceId, AWAY_WATCH_JOB.kind, userId)
  if (job && job.parkedAt === null) return
  await scheduleJob(store.database, AWAY_WATCH_JOB, {
    workspaceId: store.workspaceId,
    key: userId,
    payload: { reports: {} },
  })
}

// ---------------------------------------------------------------------------
// Accepting
// ---------------------------------------------------------------------------

const answerEffectId = (askId: string, attempt: number): string =>
  derivedEffectId(`away-answer\u0000${askId}\u0000${attempt}`)

/** What to do about one open prompt now. */
type AskStep = { do: 'answer'; effectId: string } | { do: 'wait' } | { do: 'report' }

async function askStep(
  store: SessionStore,
  ask: InteractionRow,
  row: SessionRow,
  now: number,
): Promise<AskStep> {
  // The menu of a used-up plan is no recommendation: its first row can buy credits.
  if (usageLimitStop(row.agentState)?.menu || asksAboutUsageLimit(ask)) return { do: 'wait' }
  if (recommendedAnswer(specOf(ask)) === null) return { do: 'report' }
  const ids = Array.from({ length: ANSWER_ATTEMPTS }, (_, n) => answerEffectId(ask.id, n))
  const sent = new Map((await store.effects.getMany(ids)).map((effect) => [effect.id, effect]))
  for (const [attempt, id] of ids.entries()) {
    const effect = sent.get(id)
    if (effect === undefined) return { do: 'answer', effectId: id }
    if (effect.finishedAt === undefined) return { do: 'wait' }
    // The prompt is open though its answer ended: it was refused, or its row is about to close.
    if (now - effect.finishedAt < ANSWER_RETRY_MS * (attempt + 1)) return { do: 'wait' }
  }
  return { do: 'report' }
}

const specOf = (ask: InteractionRow): InteractionAskSpec =>
  ({ kind: ask.kind, payload: ask.payload }) as InteractionAskSpec

const asksAboutUsageLimit = (ask: InteractionRow): boolean => {
  const spec = specOf(ask)
  return (
    spec.kind === 'question' &&
    spec.payload.questions.some((question) => isUsageLimitText(question.question))
  )
}

const firstLine = (text: string): string => (text.split('\n')[0] ?? '').slice(0, 200)

/** What was accepted, as the log says it. */
export function acceptedPromptText(spec: InteractionAskSpec, answer: InteractionAnswer): string {
  if (spec.kind === 'question' && answer.kind === 'question') {
    return spec.payload.questions
      .map((question, at) => {
        const chosen = (answer.selections[at]?.optionIndices ?? []).flatMap(
          (index) => question.options[index - 1]?.label ?? [],
        )
        return `“${firstLine(question.question)}”: ${firstLine(chosen.join(', '))}`
      })
      .join('\n')
  }
  switch (spec.kind) {
    case 'plan-approval':
      return 'Approved its plan'
    case 'permission':
      return 'Allowed a tool once'
    default:
      return `Accepted the recommended answer to a ${spec.kind} prompt`
  }
}

const offerMessageId = (sessionId: SessionId, offer: OfferRecord): string =>
  derivedMessageId(`away-offer\u0000${sessionId}\u0000${offer.createdAt}`)

/** The message that takes an offer's action. */
export const acceptedOfferBody = (offer: OfferRecord, label: string, prompt: string): string =>
  [
    `The person you work for is away and turned on away mode, which accepts the recommended option of every offer. For your offer "${offer.message.split('\n')[0]}" that is "${label}":`,
    '',
    prompt,
    '',
    'Nobody will answer questions now. Decide what you can yourself, and go on until the work is done.',
  ].join('\n')

// ---------------------------------------------------------------------------
// What the overseer hears about
// ---------------------------------------------------------------------------

/** A session to report, with its whole row. */
interface Stopped extends Waiting {
  readonly row: SessionRow
}

const OPEN_STAGES: ReadonlySet<string> = new Set(['planning', 'in_progress'])

/** Why a session does nothing though its work is not finished, or undefined. */
export function stoppedWithWorkLeft(
  row: SessionRow,
  now: number,
): Omit<Stopped, 'row'> | undefined {
  const state = row.agentState
  if (row.status !== 'live' || !state || state.awaitingSubagents) return undefined
  if (now - Date.parse(state.since) < IDLE_AFTER_MS) return undefined
  // It continues at the reset (`sessions/after-limit.ts`).
  if (usageLimitStop(state)) return undefined
  switch (state.phase) {
    case 'idle':
      return {
        stop: state.since,
        why:
          state.idle?.kind === 'question'
            ? 'it ended its turn with a question'
            : state.idle?.kind === 'open_todos'
              ? 'it is idle with open to-dos'
              : state.idle?.kind === 'interrupted'
                ? 'its turn was interrupted'
                : 'it is idle',
      }
    case 'errored':
      return { stop: state.since, why: 'its last turn failed' }
    case 'needs_user':
      return { stop: state.since, why: 'it waits for a person' }
    default:
      return undefined
  }
}

/** LEGACY(remove-after: 2027-03): the last message to an overseer on a task ({@link AwayWatch}). */
export const FORMER_RETURNED_BODY =
  'The person is back and has turned off away mode. Stop moving other sessions on. Bring the state paragraph of your task up to date with what was done, what you decided for them and what waits for them, move the task to review, and end with that summary.'

/** Which of these to report now, and what is remembered after it. */
export function dueReports(
  waiting: readonly Stopped[],
  reports: AwayWatch['reports'],
  running: ReadonlySet<string>,
  now: number,
): { due: Stopped[]; reports: AwayWatch['reports'] } {
  const kept = Object.fromEntries(Object.entries(reports).filter(([id]) => running.has(id)))
  const due: Stopped[] = []
  for (const one of waiting) {
    if (due.length >= SESSIONS_PER_REPORT) break
    const last = kept[one.row.id]
    if (last === undefined) {
      if (Object.keys(kept).length >= SESSIONS_REMEMBERED) continue
      kept[one.row.id] = { stop: one.stop, at: now, count: 1 }
    } else {
      const again = last.stop === one.stop
      if (last.count >= REPORTS_PER_SESSION || (again && last.repeated)) continue
      if (now - last.at < (again ? REPEAT_AFTER_MS : REPORT_GAP_MS)) continue
      kept[one.row.id] = {
        stop: one.stop,
        at: now,
        count: last.count + 1,
        ...(again ? { repeated: true as const } : {}),
      }
    }
    due.push(one)
  }
  return { due, reports: kept }
}

// ---------------------------------------------------------------------------
// The look
// ---------------------------------------------------------------------------

export class AwayLook {
  private readonly store: SessionStore
  private readonly userId: UserId
  private readonly state: AwayWatch

  constructor(
    private readonly ctx: JobRunContext<AwayWatch | undefined>,
    private readonly services: ApiServices,
  ) {
    if (!ctx.store) throw new Error(`${ctx.kind} runs in a workspace`)
    this.store = ctx.store
    this.userId = ctx.key as UserId
    this.state = ctx.payload ?? { reports: {} }
  }

  async run(): Promise<undefined> {
    if (!(await isAway(this.store, this.userId))) return await this.finish(this.state)
    const now = Date.now()
    const former = await this.formerOverseer(now)
    const run = former ? undefined : await this.openRun(now)
    const overseerId = former?.sessionId ?? run?.sessionId
    const running = (await this.store.sessions.sessionsWithStatuses(['starting', 'live'])).filter(
      (row) => this.isMine(row),
    )
    const asks = await this.store.interactions.listOpenOwnedBy(this.userId)
    const offers = await this.store.sessions.listOffers()
    const rows = new Map(running.map((row) => [row.id, row]))
    const others = [
      ...asks.map((ask) => ask.sessionId),
      ...(Object.keys(offers) as SessionId[]),
    ].filter((id) => !rows.has(id))
    // A parked session's offer waits for the person as well.
    for (const row of (await this.store.sessions.getSessions([...new Set(others)])).values())
      if (this.isMine(row)) rows.set(row.id, row)

    let accepted = 0
    const unanswered: Stopped[] = []
    const asking = new Set<string>()
    for (const ask of asks) {
      const row = rows.get(ask.sessionId)
      if (!row) continue
      asking.add(row.id)
      const step = await askStep(this.store, ask, row, now)
      if (step.do === 'report') {
        const why = `a ${ask.kind} prompt is open that Podium cannot answer`
        unanswered.push({ row, stop: ask.id, why })
      } else if (step.do === 'answer' && accepted < ACCEPTED_PER_LOOK) {
        accepted++
        await this.guarded('answer a prompt', row.id, async () => {
          await this.answer(ask, step, row, run, now)
        })
      }
    }
    for (const [sessionId, offer] of Object.entries(offers)) {
      const row = rows.get(sessionId as SessionId)
      if (!row || row.id === overseerId || row.role || asking.has(row.id)) continue
      const action = recommendedAction(offer)
      if (!action) continue
      asking.add(row.id)
      if (accepted >= ACCEPTED_PER_LOOK) continue
      // Sent before, and still offered: it could not be delivered. The offer stays for the person.
      if (await this.store.messages.getMessage(offerMessageId(row.id, offer))) continue
      accepted++
      await this.guarded('accept an offer', row.id, async () => {
        await this.acceptOffer(row, offer, action, run, now)
      })
    }

    const idle = running.flatMap((row) => {
      if (row.id === overseerId || row.role || row.agentKind === 'shell' || asking.has(row.id))
        return []
      const stopped = stoppedWithWorkLeft(row, now)
      return stopped && row.issueId ? [{ row, ...stopped }] : []
    })
    const issues = await this.store.issues.getIssues(idle.map(({ row }) => row.issueId as string))
    const waiting = [
      ...unanswered.filter(({ row }) => row.id !== overseerId),
      ...idle.filter(({ row }) => {
        const issue = issues.get(row.issueId as string)
        return !!issue && !issue.archived && !issue.deletedAt && OPEN_STAGES.has(issue.stage)
      }),
    ]
    const overseer = former ?? (run ? await this.overseer(run, running, now) : {})
    const told = overseer.place
      ? { due: waiting.slice(0, SESSIONS_PER_REPORT), ...remember(waiting, now) }
      : overseer.sessionId
        ? dueReports(waiting, this.state.reports, new Set(rows.keys()), now)
        : { due: [], reports: this.state.reports }
    return await this.finish(former ? this.state : { reports: this.state.reports }, async () => {
      if (run && overseer.place) await this.startOverseer(run, overseer.place, told.due, now)
      else if (overseer.sessionId && told.due.length > 0)
        await this.tellOverseer(overseer.sessionId, `report\u0000${now}`, reportBody(told.due))
      return { ...(former ? { overseer: this.state.overseer } : {}), reports: told.reports }
    })
  }

  private isMine(row: SessionRow): boolean {
    return row.ownerUserId === this.userId && !row.archived && !row.deletedAt
  }

  /** One failed answer must not keep the others from being sent. It is tried at the next look. */
  private async guarded(what: string, sessionId: string, act: () => Promise<void>): Promise<void> {
    try {
      await this.ctx.checkpoint(act)
    } catch (error) {
      if (this.ctx.signal.aborted) throw error
      log.warn(`away mode could not ${what}`, { sessionId, error: String(error) })
    }
  }

  private async answer(
    ask: InteractionRow,
    step: { effectId: string },
    row: SessionRow,
    run: OverseerRunRow | undefined,
    now: number,
  ): Promise<void> {
    const answer = recommendedAnswer(specOf(ask))
    if (answer === null) return
    await this.services.effects.createInUnit(this.services.away.writer, {
      id: step.effectId,
      kind: SESSION_ANSWER_KIND,
      target: { kind: 'session', id: ask.sessionId },
      input: { via: 'interaction', interactionId: ask.id, answer },
      createdBy: this.userId,
      actor: AWAY_ACTOR,
    })
    // Sent again after a failure, it is the same acceptance.
    if (run && step.effectId === answerEffectId(ask.id, 0))
      await this.log(run, now, row, acceptedPromptText(specOf(ask), answer), ask.id)
  }

  /** Podium's own line in the run's log, in the transaction of what it says. */
  private async log(
    run: OverseerRunRow,
    now: number,
    row: SessionRow,
    body: string,
    promptId?: string,
  ): Promise<void> {
    await this.store.overseer.append(
      run,
      {
        kind: 'accepted',
        body,
        sessionId: row.id,
        issueId: row.issueId ?? null,
        ...(promptId ? { promptId } : {}),
      },
      new Date(now).toISOString(),
    )
  }

  private async acceptOffer(
    row: SessionRow,
    offer: OfferRecord,
    action: OfferRecord['actions'][number],
    run: OverseerRunRow | undefined,
    now: number,
  ): Promise<void> {
    const sessionId = row.id
    const sent = await this.services.messages.sendInTransaction(
      this.services.away.writer,
      { kind: 'system', name: AWAY_SENDER },
      {
        messageId: offerMessageId(sessionId, offer),
        to: { kind: 'session', id: sessionId },
        kind: 'message',
        urgency: 'next-turn',
        lifecycle: 'wake',
        body: acceptedOfferBody(offer, action.label, action.prompt),
      },
    )
    if (sent.disposition === 'dead_letter') return
    await this.services.sessionColumns.clearOffer(this.services.away.writer, sessionId)
    if (run) await this.log(run, now, row, `Offer “${firstLine(offer.message)}”: ${action.label}`)
  }

  /** The one of a watch that began before runs (see {@link AwayWatch}), while it lives. */
  private async formerOverseer(
    now: number,
  ): Promise<{ sessionId?: SessionId; place?: undefined } | undefined> {
    const former = this.state.overseer
    if (!former) return undefined
    const row = await this.store.sessions.getSession(former.sessionId)
    // It cannot be told anything before it has a row.
    if (row === undefined) return now - former.startedAt < START_TAKES_MS ? {} : undefined
    return row.status !== 'exited' && this.isMine(row) ? { sessionId: former.sessionId } : undefined
  }

  /** The person's run. One still waiting for its handover is closed first: they left again. */
  private async openRun(now: number): Promise<OverseerRunRow> {
    const open = await this.store.overseer.openRun(this.userId)
    if (open && open.handoverAskedAt === null) return open
    return await this.ctx.checkpoint(async () => {
      if (open) await this.closeRun(open, now)
      return await this.store.overseer.openOrGetRun(this.userId, new Date(now).toISOString())
    })
  }

  /** The overseer to tell, or where to start one, or neither (it starts, or there is no place). */
  private async overseer(
    run: OverseerRunRow,
    running: readonly SessionRow[],
    now: number,
  ): Promise<
    | { place?: undefined; sessionId?: SessionId }
    | { place: { machineId: SessionRow['machineId']; cwd: string }; sessionId?: undefined }
  > {
    if (run.sessionId) {
      const row = await this.store.sessions.getSession(run.sessionId)
      if (row === undefined && this.isStarting(run, now)) return {}
      if (row && row.status !== 'exited' && this.isMine(row)) return { sessionId: run.sessionId }
      if (run.starts >= OVERSEER_STARTS) return {}
    }
    const place = await this.overseerPlace(running)
    return place ? { place } : {}
  }

  private isStarting(run: OverseerRunRow, now: number): boolean {
    return run.sessionStartedAt !== null && now - Date.parse(run.sessionStartedAt) < START_TAKES_MS
  }

  /** The project of the session used last, at its root: the overseer edits nothing, and a folder
   *  of another task's worktree would make it part of that task. */
  private async overseerPlace(running: readonly SessionRow[]) {
    const repos = await this.store.repos.listRepos()
    const byUse = [...running].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
    for (const row of byUse) {
      const root = repos
        .filter((repo) => repo.machineId === row.machineId)
        .filter((repo) => isMachinePathWithinRoot(repo.path, row.cwd))
        .sort((a, b) => b.path.length - a.path.length)[0]
      if (root) return { machineId: row.machineId, cwd: root.path }
    }
    const first = repos[0]
    return first && { machineId: first.machineId, cwd: first.path }
  }

  private async startOverseer(
    run: OverseerRunRow,
    place: { machineId: SessionRow['machineId']; cwd: string },
    waiting: readonly Stopped[],
    now: number,
  ): Promise<void> {
    const start = run.starts + 1
    const sessionId = derivedSessionId(`away-overseer\u0000${run.id}\u0000${start}`)
    const instructions = await this.store.settings.preferenceFor(
      this.userId,
      STANDING_INSTRUCTIONS_PREFERENCE,
    )
    // First the run: one that ended since the look read it starts nothing.
    const started = await this.store.overseer.startSession(
      run.id,
      sessionId,
      new Date(now).toISOString(),
    )
    if (started === undefined) return
    // The one it replaces is gone for good, and its monitors with it.
    if (run.sessionId) await endMonitorsOf(this.services.monitors.delivery, run.sessionId)
    await spawnThroughLaunchRecord(this.services.effects, this.services.away.writer, {
      sessionId,
      ownerUserId: this.userId,
      cwd: place.cwd,
      machineId: place.machineId,
      role: OVERSEER_ROLE,
      title: 'Overseer',
      name: 'Overseer',
      initialPrompt: overseerPrompt({
        waiting,
        instructions: typeof instructions === 'string' ? instructions : '',
        handover: (await this.store.overseer.lastHandover(this.userId))?.handover ?? undefined,
        log: start > 1 ? await this.store.overseer.entries(run, LOG_FOR_RESTART) : [],
        start,
      }),
    })
  }

  private async tellOverseer(sessionId: SessionId, about: string, body: string): Promise<void> {
    await this.services.messages.sendInTransaction(
      this.services.away.writer,
      { kind: 'system', name: AWAY_SENDER },
      {
        messageId: derivedMessageId(`away-overseer\u0000${sessionId}\u0000${about}`),
        to: { kind: 'session', id: sessionId },
        kind: 'message',
        urgency: 'next-turn',
        lifecycle: 'wake',
        body,
      },
    )
  }

  /**
   * The look's last write. The preference is read again in it: turned off, the run ends
   * ({@link endRun}) and the job with it; otherwise the next look is saved.
   */
  private async finish(state: AwayWatch, write?: () => Promise<AwayWatch>): Promise<undefined> {
    const now = Date.now()
    return await this.ctx.commit(async () => {
      let next = state
      if (await isAway(this.store, this.userId)) {
        if (write) next = await write()
      } else {
        const ended = (await this.endFormer(state, now)) && (await this.endRun(now))
        if (ended) return
      }
      await scheduleJob(this.store.database, AWAY_WATCH_JOB, {
        workspaceId: this.store.workspaceId,
        key: this.userId,
        payload: next,
        due: { delayMs: LOOK_EVERY_MS },
      })
    }, 'done')
  }

  /** LEGACY(remove-after: 2027-03): see {@link AwayWatch}. One still starting is waited for, or it
   *  would work on for a person who is there. */
  private async endFormer(state: AwayWatch, now: number): Promise<boolean> {
    const former = state.overseer
    if (!former) return true
    if ((await this.store.sessions.getSession(former.sessionId)) !== undefined) {
      await this.tellOverseer(former.sessionId, `returned\u0000${now}`, FORMER_RETURNED_BODY)
      return true
    }
    return now - former.startedAt >= START_TAKES_MS
  }

  /** The person is back. True once the run is closed: its handover is written, or will not come. */
  private async endRun(now: number): Promise<boolean> {
    const run = await this.store.overseer.openRun(this.userId)
    if (run === undefined) return true
    const session = run.sessionId ? await this.store.sessions.getSession(run.sessionId) : undefined
    const asked = run.handoverAskedAt
    if (asked === null) await this.store.overseer.askHandover(run.id, new Date(now).toISOString())
    // Its start is on the way: it is parked when it is there. It has done nothing to hand over.
    if (session === undefined && this.isStarting(run, now)) return false
    const canAnswer = session !== undefined && session.status !== 'exited' && this.isMine(session)
    if (canAnswer && run.handover === null) {
      if (asked === null) {
        await this.tellOverseer(session.id, `returned\u0000${run.id}`, RETURNED_BODY)
        return false
      }
      // Asked before its session was there, it was never told.
      const told = run.sessionStartedAt !== null && session.createdAt <= asked
      if (told && now - Date.parse(asked) < HANDOVER_TAKES_MS) return false
    }
    await this.closeRun(run, now)
    return true
  }

  /** Close a run, with a handover from its log when it has none, and park its session. */
  private async closeRun(run: OverseerRunRow, now: number): Promise<void> {
    if (run.handover === null)
      await this.store.overseer.writeHandover(
        run.id,
        handoverFromLog(await this.store.overseer.entries(run)),
        'log',
      )
    await this.store.overseer.endRun(run.id, new Date(now).toISOString())
    if (run.sessionId) await endMonitorsOf(this.services.monitors.delivery, run.sessionId)
    const session = run.sessionId ? await this.store.sessions.getSession(run.sessionId) : undefined
    if (session === undefined || session.status === 'exited') return
    await this.services.away.writer.commit({
      write: async (scope) =>
        await this.services.sessionRows.wish(scope, session.id, 'hibernated', {
          user: null,
          agent: null,
        }),
    })
  }
}

/** Every session a new overseer's first message names counts as reported. */
const remember = (waiting: readonly Stopped[], now: number) => ({
  reports: Object.fromEntries(
    waiting
      .slice(0, SESSIONS_PER_REPORT)
      .map(({ row, stop }) => [row.id, { stop, at: now, count: 1 }]),
  ),
})
