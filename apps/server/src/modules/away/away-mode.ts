/**
 * AWAY MODE (POD-121): the person is not there, and nothing may wait for them.
 *
 * It is one personal preference, `away.enabled`. While it is on, ONE JOB per person
 * (`away.watch`, key: the person) looks at their sessions every {@link LOOK_EVERY_MS} and
 *
 * - does with every open prompt and offer what the person's policy says (`policy.ts`): accepts the
 *   recommended option (`recommended.ts`), leaves it to the overseer, or holds it for the person;
 * - keeps one OVERSEER, a session of the person with the role `overseer` and on no task (POD-154),
 *   and tells it which sessions stopped with work left and which prompts it decides. That takes
 *   judgment, so the agent does it, with the commands `overseer-rules.ts` names.
 *
 * A PROMPT LEFT TO THE OVERSEER is never accepted because time ran out. It is reminded once after
 * {@link REMIND_AFTER_MS}, and {@link HOLD_AFTER_MS} after it was told the prompt is held: an open
 * entry of the run, which waits quietly and leads the handover. So it is when no overseer is left.
 * An entry is settled when its prompt closes, whoever answered it.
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
 * that runs twice sends it once. The job's payload holds only what no row says: which stops and
 * prompts the overseer was told about.
 */
import { AWAY_SENDER } from '@podium/commands'
import { createLogger } from '@podium/logger'
import {
  type AwayPolicy,
  IssueIdField,
  isMachinePathWithinRoot,
  OVERSEER_ROLE,
  type SessionId,
  SessionIdField,
  type UserId,
  usageLimitStop,
} from '@podium/model'
import type { InteractionAnswer } from '@podium/protocol'
import type { LedgerWriter } from '@podium/sync'
import { z } from 'zod'
import type { ApiServices } from '../../api-services'
import { derivedMessageId, derivedSessionId } from '../../message-ids'
import type { SessionRow, SessionStore } from '../../store'
import type { InteractionRow } from '../../store/interactions'
import type { OverseerEntryRow, OverseerRunRow } from '../../store/overseer'
import type { IssueRow, OfferRecord } from '../../store/types'
import { SESSION_ANSWER_KIND } from '../interactions/answer-submit'
import type { JobKindRef, JobRunContext } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { endMonitorsOf } from '../monitors/delivery'
import { returnKeptWords, sendKeptWords, takeNote } from '../overseer/person'
import { spawnThroughLaunchRecord } from '../sessions/launch-submit'
import { AWAY_ACTOR, AWAY_PREFERENCE, AWAY_UNTIL_PREFERENCE, isAwayNow } from './actor'
import {
  handoverFromLog,
  overseerPrompt,
  promptsBody,
  RETURNED_BODY,
  reportBody,
  TIME_IS_UP_BODY,
  type Waiting,
} from './overseer-text'
import {
  ANSWER_ATTEMPTS,
  type AwayPrompt,
  answeredText,
  answersSent,
  awayPolicyOf,
  decisionOn,
  firstLine,
  holdPrompt,
  isOwnSession,
  offerMessageId,
  openPrompts,
  ownDecisionOn,
  promptLines,
  specOf,
} from './prompts'
import { recommendedAction, recommendedAnswer } from './recommended'

const log = createLogger('server:away')

export { AWAY_PREFERENCE, RETURNED_BODY }

export const LOOK_EVERY_MS = 15_000
/** A stop this short is an agent between two turns. */
export const IDLE_AFTER_MS = 90_000
/** How long before a running overseer is told of an idle session: its monitors told it already
 *  (`overseer/starting-monitors.ts`), and this is for what they missed. */
export const BACKSTOP_AFTER_MS = 10 * 60_000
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
/** An answer of Podium's that was not delivered is sent again, after one more minute each time. */
const ANSWER_RETRY_MS = 60_000
/** An overseer that has not decided a prompt is reminded once, */
export const REMIND_AFTER_MS = 10 * 60_000
/** and this long after it was told, the prompt is held for the person. */
export const HOLD_AFTER_MS = 2 * REMIND_AFTER_MS
/** Bounds one message, and the payload: further prompts wait for one of these to close. */
const PROMPTS_PER_LOOK = 10
const PROMPTS_REMEMBERED = 40
const HELD_PER_LOOK = 40
export const OVERSEER_STARTS = 3
/** How much of the log a replacement is given. */
const LOG_FOR_RESTART = 60
/** A start whose session has no row after this long has failed. */
export const START_TAKES_MS = 5 * 60_000
/** How long a run waits for its handover after the person is back. */
export const HANDOVER_TAKES_MS = 3 * 60_000
/** What the person says to every overseer, and to the one of this time away. */
const INSTRUCTIONS_PREFERENCES = ['away.thisTime.instructions', 'away.instructions'] as const
/** The choices of one time away (`AwayThisTime`): gone when it is over. */
export const THIS_TIME_PREFERENCES = [
  'away.thisTime.policy',
  'away.thisTime.instructions',
  AWAY_UNTIL_PREFERENCE,
] as const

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
  /** Per prompt or offer the overseer decides: when it was told, and whether it was reminded. */
  prompts: z
    .record(z.object({ at: z.number().int(), reminded: z.literal(true).optional() }))
    .default({}),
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

/** What this person chose for one time away and is still stored. */
async function choicesForThisTime(store: SessionStore, userId: UserId): Promise<string[]> {
  const chosen = await store.settings.userPreferences.getFor(userId)
  return THIS_TIME_PREFERENCES.filter((key) => chosen.has(key))
}

/** Start watching for a person who is away, in the caller's transaction, or for one last look that
 *  forgets what they chose for one time away. A job already there keeps what it knows: it reads
 *  the preferences itself. */
export async function watchWhileAway(store: SessionStore, userId: UserId): Promise<void> {
  if (!(await isAwayNow(store, userId)) && (await choicesForThisTime(store, userId)).length === 0)
    return
  const job = await store.database.jobs.get(store.workspaceId, AWAY_WATCH_JOB.kind, userId)
  if (job && job.parkedAt === null) return
  await scheduleJob(store.database, AWAY_WATCH_JOB, {
    workspaceId: store.workspaceId,
    key: userId,
    payload: { reports: {}, prompts: {} },
  })
}

// ---------------------------------------------------------------------------
// Accepting
// ---------------------------------------------------------------------------

/** Podium's own answer to a prompt it accepts: send it, wait, or give up on it. */
type AcceptStep = { do: 'answer'; effectId: string; attempt: number } | { do: 'wait' | 'give-up' }

async function acceptStep(store: SessionStore, askId: string, now: number): Promise<AcceptStep> {
  const { next, pending, failed } = await answersSent(store, 'away-answer', askId)
  if (pending) return { do: 'wait' }
  // The prompt is open though its answer ended: it was refused, or its row is about to close.
  const attempt = next?.attempt ?? ANSWER_ATTEMPTS
  if (failed && now - (failed.finishedAt ?? now) < ANSWER_RETRY_MS * attempt) return { do: 'wait' }
  return next ? { do: 'answer', ...next } : { do: 'give-up' }
}

/** The message that takes an offer's action. */
export const acceptedOfferBody = (offer: OfferRecord, label: string, prompt: string): string =>
  [
    `The person you work for is away and turned on away mode, which accepts the recommended option of an offer like yours. For your offer "${offer.message.split('\n')[0]}" that is "${label}":`,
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
  /** Of an idle session: since when, in epoch milliseconds. */
  readonly idleSince?: number
}

const OPEN_STAGES: ReadonlySet<string> = new Set(['planning', 'in_progress'])

/** Whether a task is under way: a session that stops on it stops with work left. */
export const isOpenWork = (issue: Pick<IssueRow, 'stage' | 'archived' | 'deletedAt'>): boolean =>
  !issue.archived && !issue.deletedAt && OPEN_STAGES.has(issue.stage)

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

/** The overseer to tell, or where to start one, or that there will be none. None of them: it is
 *  starting. */
interface OverseerNow {
  readonly sessionId?: SessionId
  readonly place?: { readonly machineId: SessionRow['machineId']; readonly cwd: string }
  readonly gone?: true
}

interface Asked {
  /** To tell the overseer of now, and to remind it of. */
  readonly fresh: AwayPrompt[]
  readonly again: AwayPrompt[]
  readonly toHold: { prompt: AwayPrompt; why: string }[]
  /** What it knows after that. */
  readonly prompts: AwayWatch['prompts']
}
const NOTHING_ASKED: Asked = { fresh: [], again: [], toHold: [], prompts: {} }

/** An overseer's own prompt for something it may not do itself. */
const REFUSED: InteractionAnswer = {
  kind: 'permission',
  decision: 'deny',
  feedback: 'An overseer does not do this itself. Go on without it.',
}
const NOT_DELIVERED = 'The answer could not be delivered to the session.'
const NOT_DECIDED = 'The overseer did not decide it in time.'
const NO_OVERSEER = 'There was no overseer to decide it.'

const withWhy = (prompts: readonly AwayPrompt[], why: string) =>
  prompts.map((prompt) => ({ prompt, why }))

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
    this.state = ctx.payload ?? { reports: {}, prompts: {} }
  }

  async run(): Promise<undefined> {
    if (!(await isAwayNow(this.store, this.userId))) return await this.finish(this.state)
    const now = Date.now()
    const former = await this.formerOverseer(now)
    const run = former ? undefined : await this.openRun(now)
    const overseerId = former?.sessionId ?? run?.sessionId
    const running = (await this.store.sessions.sessionsWithStatuses(['starting', 'live'])).filter(
      (row) => this.isMine(row),
    )
    const { rows, prompts, open, asking } = await openPrompts(
      this.store,
      this.userId,
      running,
      overseerId,
    )

    const policy = await awayPolicyOf(this.store, this.userId)
    const kept = run ? await this.store.overseer.openItems(run) : []
    const held = new Set(kept.map((item) => item.promptId))
    let accepted = 0
    /** What the overseer decides, what waits for the person, and why. */
    const forOverseer: AwayPrompt[] = []
    const toHold: { prompt: AwayPrompt; why: string }[] = []
    for (const prompt of prompts) {
      if (held.has(prompt.id)) continue
      const { row } = prompt
      if ('ask' in prompt) {
        const { ask } = prompt
        const own = row.id === overseerId
        const { by, why } = own ? ownDecisionOn(row, ask, policy) : decisionOn(prompt, policy)
        if (by === 'hold') toHold.push({ prompt, why: why ?? '' })
        else if (by === 'overseer') forOverseer.push(prompt)
        else {
          const step = await acceptStep(this.store, ask.id, now)
          if (step.do === 'give-up') {
            if (own) toHold.push({ prompt, why: NOT_DELIVERED })
            else forOverseer.push(prompt)
          } else if (step.do === 'answer' && accepted < ACCEPTED_PER_LOOK) {
            accepted++
            await this.guarded('answer a prompt', row.id, async () => {
              const answer = by === 'refuse' ? REFUSED : recommendedAnswer(specOf(ask))
              if (answer) await this.answer(ask, answer, step, row, run, now)
            })
          }
        }
        continue
      }
      const { offer } = prompt
      const { by, why } = decisionOn(prompt, policy)
      if (by === 'hold') toHold.push({ prompt, why: why ?? '' })
      // Taken before, and still offered: it could not be delivered.
      else if (await this.store.messages.getMessage(offerMessageId(row.id, offer)))
        toHold.push({ prompt, why: NOT_DELIVERED })
      else if (by === 'overseer') forOverseer.push(prompt)
      else if (accepted < ACCEPTED_PER_LOOK) {
        const action = recommendedAction(offer)
        if (!action) continue
        accepted++
        await this.guarded('accept an offer', row.id, async () => {
          await this.acceptOffer(row, offer, action, run, now)
        })
      }
    }
    for (const item of kept)
      if (item.promptId && !open.has(item.promptId))
        await this.guarded('settle a held prompt', item.sessionId ?? '', async () => {
          await this.settle(item, now)
        })

    const idle = running.flatMap((row) => {
      if (row.id === overseerId || row.role || row.agentKind === 'shell' || asking.has(row.id))
        return []
      const stopped = stoppedWithWorkLeft(row, now)
      return stopped && row.issueId
        ? [{ row, ...stopped, idleSince: Date.parse(stopped.stop) }]
        : []
    })
    const issues = await this.store.issues.getIssues(idle.map(({ row }) => row.issueId as string))
    const waiting: Stopped[] = [
      // LEGACY(remove-after: 2027-03): a former overseer has no run to decide or hold a prompt in.
      ...(former ? [...forOverseer, ...toHold.map(({ prompt }) => prompt)] : [])
        .filter(({ row }) => row.id !== overseerId)
        .map(({ id, row }) => ({
          row,
          stop: id,
          why: 'a prompt or an offer waits for the person',
        })),
      ...idle.filter(({ row }) => {
        const issue = issues.get(row.issueId as string)
        return issue !== undefined && isOpenWork(issue)
      }),
    ]
    const overseer = former ?? (run ? await this.overseer(run, running, now) : {})
    const told = overseer.place
      ? { due: waiting.slice(0, SESSIONS_PER_REPORT), ...remember(waiting, now) }
      : overseer.sessionId
        ? dueReports(
            waiting.filter(
              (one) => one.idleSince === undefined || now - one.idleSince >= BACKSTOP_AFTER_MS,
            ),
            this.state.reports,
            new Set(rows.keys()),
            now,
          )
        : { due: [], reports: this.state.reports }
    const asked = run ? await this.askOverseer(overseer, forOverseer, now) : NOTHING_ASKED
    if (run)
      for (const { prompt, why } of [...asked.toHold, ...toHold].slice(0, HELD_PER_LOOK))
        await this.guarded('hold a prompt', prompt.row.id, async () => {
          await holdPrompt(this.store, run, prompt, why, now)
        })
    const before = former
      ? this.state
      : { reports: this.state.reports, prompts: this.state.prompts }
    return await this.finish(before, async () => {
      if (run && overseer.place)
        await this.startOverseer(run, overseer.place, told.due, policy, now)
      else if (overseer.sessionId) {
        if (told.due.length > 0)
          await this.tellOverseer(overseer.sessionId, `report\u0000${now}`, reportBody(told.due))
        if (asked.fresh.length + asked.again.length > 0)
          await this.tellOverseer(
            overseer.sessionId,
            `prompts\u0000${now}`,
            promptsBody(asked.fresh.map(promptLines), asked.again.map(promptLines)),
          )
      }
      if (run && overseer.sessionId)
        await sendKeptWords(this.ports, this.services.away.writer, run, new Date(now).toISOString())
      return {
        ...(former ? { overseer: this.state.overseer } : {}),
        reports: told.reports,
        prompts: asked.prompts,
      }
    })
  }

  private get ports() {
    return { store: this.store, services: this.services }
  }

  private isMine(row: SessionRow): boolean {
    return isOwnSession(row, this.userId)
  }

  /**
   * Which prompts to tell the overseer of, to remind it of, and to hold instead. The clock of a
   * prompt starts when this overseer is told: while one starts, or after another took its place,
   * nothing has been asked yet. An answer that failed starts it again.
   */
  private async askOverseer(
    overseer: OverseerNow,
    prompts: readonly AwayPrompt[],
    now: number,
  ): Promise<Asked> {
    if (overseer.gone) return { ...NOTHING_ASKED, toHold: withWhy(prompts, NO_OVERSEER) }
    if (!overseer.sessionId) return NOTHING_ASKED
    const asked: Asked = { fresh: [], again: [], toHold: [], prompts: {} }
    const later: AwayPrompt[] = []
    for (const prompt of prompts) {
      const known = this.state.prompts[prompt.id]
      if (known === undefined) {
        later.push(prompt)
        continue
      }
      if ('ask' in prompt) {
        const sent = await answersSent(this.store, 'overseer-answer', prompt.id)
        if (sent.pending) {
          asked.prompts[prompt.id] = known
          continue
        }
        if (sent.failed && (sent.failed.finishedAt ?? 0) > known.at) {
          if (sent.next) later.push(prompt)
          else asked.toHold.push({ prompt, why: NOT_DELIVERED })
          continue
        }
      }
      if (now - known.at >= HOLD_AFTER_MS && known.reminded)
        asked.toHold.push({ prompt, why: NOT_DECIDED })
      else if (now - known.at >= REMIND_AFTER_MS && !known.reminded) {
        asked.again.push(prompt)
        asked.prompts[prompt.id] = { ...known, reminded: true }
      } else asked.prompts[prompt.id] = known
    }
    const room = Math.min(PROMPTS_PER_LOOK, PROMPTS_REMEMBERED - Object.keys(asked.prompts).length)
    for (const prompt of later.slice(0, Math.max(0, room))) {
      asked.fresh.push(prompt)
      asked.prompts[prompt.id] = { at: now }
    }
    return asked
  }

  /** A held prompt that closed no longer waits for the person. */
  private async settle(item: OverseerEntryRow, now: number): Promise<void> {
    const ask = item.promptId ? await this.store.interactions.get(item.promptId) : null
    await this.store.overseer.settle(item.id, {
      state: ask?.status === 'answered' ? 'answered' : 'cleared',
      at: new Date(now).toISOString(),
    })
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
    answer: InteractionAnswer,
    step: { effectId: string; attempt: number },
    row: SessionRow,
    run: OverseerRunRow | undefined,
    now: number,
  ): Promise<void> {
    await this.services.effects.createInUnit(this.services.away.writer, {
      id: step.effectId,
      kind: SESSION_ANSWER_KIND,
      target: { kind: 'session', id: ask.sessionId },
      input: { via: 'interaction', interactionId: ask.id, answer },
      createdBy: this.userId,
      actor: AWAY_ACTOR,
    })
    // Sent again after a failure, it is the same acceptance.
    if (run && step.attempt === 0)
      await this.log(
        run,
        now,
        row,
        answeredText(specOf(ask), answer),
        ask.id,
        answer === REFUSED ? 'noted' : 'accepted',
      )
  }

  /** Podium's own line in the run's log, in the transaction of what it says. */
  private async log(
    run: OverseerRunRow,
    now: number,
    row: SessionRow,
    body: string,
    promptId?: string,
    kind: 'accepted' | 'noted' = 'accepted',
  ): Promise<void> {
    await this.store.overseer.append(
      run,
      {
        kind,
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
  ): Promise<{ sessionId?: SessionId; place?: undefined; gone?: undefined } | undefined> {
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
      const at = new Date(now).toISOString()
      const run = await this.store.overseer.openOrGetRun(this.userId, at)
      await takeNote(this.store, run, at)
      return run
    })
  }

  private async overseer(
    run: OverseerRunRow,
    running: readonly SessionRow[],
    now: number,
  ): Promise<OverseerNow> {
    if (run.sessionId) {
      const row = await this.store.sessions.getSession(run.sessionId)
      if (row === undefined && this.isStarting(run, now)) return {}
      if (row && row.status !== 'exited' && this.isMine(row)) return { sessionId: run.sessionId }
      if (run.starts >= OVERSEER_STARTS) return { gone: true }
    }
    const place = await this.overseerPlace(running)
    return place ? { place } : { gone: true }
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
    policy: AwayPolicy,
    now: number,
  ): Promise<void> {
    const start = run.starts + 1
    const sessionId = derivedSessionId(`away-overseer\u0000${run.id}\u0000${start}`)
    const chosen = await this.store.settings.userPreferences.getFor(this.userId)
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
        policy,
        instructions: INSTRUCTIONS_PREFERENCES.map((key) => chosen.get(key))
          .filter((text) => typeof text === 'string')
          .join('\n\n'),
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
      const end = (await isAwayNow(this.store, this.userId)) ? 'away' : await this.endByTime(now)
      if (end === 'away') {
        if (write) next = await write()
      } else {
        await this.forgetThisTime()
        const ended =
          (await this.endFormer(state, now)) && (await this.endRun(now, end === 'by time'))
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

  /**
   * How this time away ends. With the switch still on it reached its own end: it is turned off, as
   * the person asked when they left, and the run's log says so. Decided on what is stored in the
   * write itself: an end the person moved, or a new time away, leaves everything as it is.
   */
  private async endByTime(now: number): Promise<'away' | 'by time' | 'by the person'> {
    const { result } = await this.services.away.writer.commit({
      write: async (): Promise<'away' | 'by time' | 'by the person'> => {
        if (await isAwayNow(this.store, this.userId)) return 'away'
        if ((await this.store.settings.preferenceFor(this.userId, AWAY_PREFERENCE)) !== true)
          return 'by the person'
        const at = new Date(now).toISOString()
        await this.store.settings.userPreferences.set(this.userId, AWAY_PREFERENCE, false, at)
        const run = await this.store.overseer.openRun(this.userId)
        if (run)
          await this.store.overseer.append(
            run,
            { kind: 'noted', body: 'Away mode ended by itself, at the time you set.' },
            at,
          )
        return 'by time'
      },
    })
    return result
  }

  /** The choices of one time away end with it, the handover still to come or not. */
  private async forgetThisTime(): Promise<void> {
    const keys = await choicesForThisTime(this.store, this.userId)
    if (keys.length === 0) return
    await this.services.away.writer.commit({
      write: async () => {
        for (const key of keys) await this.store.settings.userPreferences.clear(this.userId, key)
      },
    })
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

  /** Away mode is off, `byTime` or by the person. True once the run is closed: its handover is written, or will not come. */
  private async endRun(now: number, byTime: boolean): Promise<boolean> {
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
        await this.tellOverseer(
          session.id,
          `returned\u0000${run.id}`,
          byTime ? TIME_IS_UP_BODY : RETURNED_BODY,
        )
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
    await returnKeptWords(this.store, run, new Date(now).toISOString())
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
