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
 * NOBODY SITS AT THE OVERSEER (POD-247). Podium answers its own prompts, allowed once or refused,
 * and holds none of them for the person. It judges at every look whether the overseer is able to
 * work (`supervise.ts`): a stuck one is interrupted once and then replaced, one whose plan is used
 * up waits for the reset. While none is able, the run's log and one notice say so and why, and the
 * person's ordinary pushes come again (`oversight.ts`). What the person changes while away
 * (instructions, policy, end) is sent to it in full.
 *
 * EVERYTHING IS READ FROM ROWS. What was sent has an id derived from what it answers, so a look
 * that runs twice sends it once. The job's payload (`watch-state.ts`) holds only what no row says:
 * what the overseer was told, and what keeps it from working.
 */
import { createHash } from 'node:crypto'
import { AUTO_CONTINUE_SENDER, AWAY_SENDER } from '@podium/commands'
import { createLogger } from '@podium/logger'
import {
  type AwayPolicy,
  isMachinePathWithinRoot,
  isMessagePending,
  OVERSEER_ROLE,
  type SessionId,
  type UserId,
  usageLimitStop,
} from '@podium/model'
import type { InteractionAnswer } from '@podium/protocol'
import { isMachineCommandEnded, type MachineCommandState } from '@podium/protocol/daemon'
import type { LedgerWriter } from '@podium/sync'
import type { ApiServices } from '../../api-services'
import { isRetryableErrored } from '../../auto-continue'
import { derivedMessageId, derivedSessionId } from '../../message-ids'
import type { SessionRow, SessionStore } from '../../store'
import type { InteractionRow } from '../../store/interactions'
import type { OverseerEntryRow, OverseerRunRow } from '../../store/overseer'
import type { IssueRow, OfferRecord } from '../../store/types'
import { SESSION_ANSWER_KIND } from '../interactions/answer-submit'
import { closeInteractionsOfSession } from '../interactions/session-ended'
import type { JobRunContext } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { endMonitorsOf } from '../monitors/delivery'
import { namesIn } from '../overseer/names'
import { keepUnread, returnKeptWords, sendAgain, sendKeptWords, takeNote } from '../overseer/person'
import { noOverseerWorks, overseerWorks } from '../overseer/push'
import { createInterruptCommand } from '../sessions/interrupt-command'
import { spawnThroughLaunchRecord } from '../sessions/launch-submit'
import { AWAY_ACTOR, AWAY_PREFERENCE, AWAY_UNTIL_PREFERENCE, isAwayNow } from './actor'
import {
  handoverFromLog,
  lostBody,
  type OverseerWords,
  overseerPrompt,
  promptsBody,
  RETURNED_BODY,
  reportBody,
  stuckBody,
  TIME_IS_UP_BODY,
  type Waiting,
  wordsBody,
  wordsThatFit,
} from './overseer-text'
import { awayPolicyFrom } from './policy'
import {
  ANSWER_ATTEMPTS,
  type AwayPrompt,
  answeredText,
  answersSent,
  decisionOn,
  firstLine,
  holdPrompt,
  isOwnSession,
  offerMessageId,
  openPrompts,
  ownAnswer,
  ownPromptText,
  promptLines,
  specOf,
} from './prompts'
import { recommendedAction, recommendedAnswer } from './recommended'
import { diagnose, RESCUE_TAKES_MS } from './supervise'
import {
  AWAY_WATCH_JOB,
  type AwayWatch,
  type RunWatch,
  type Trouble,
  type TroubleKind,
} from './watch-state'

const log = createLogger('server:away')

export { AWAY_PREFERENCE, AWAY_WATCH_JOB, type AwayWatch, RETURNED_BODY }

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
/** An overseer that worked this long is well again: what stops it next is told anew. */
export const WELL_AFTER_MS = 10 * 60_000
/** The choices of one time away (`AwayThisTime`): gone when it is over. */
export const THIS_TIME_PREFERENCES = [
  'away.thisTime.policy',
  'away.thisTime.instructions',
  AWAY_UNTIL_PREFERENCE,
] as const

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
  readonly place?: Place
  /** None can work for long, or at all: the reason a prompt left to it is held. */
  readonly unable?: string
  /** It was interrupted and may go on: nothing is told or forgotten meanwhile. */
  readonly paused?: true
}
interface Place {
  readonly machineId: SessionRow['machineId']
  readonly cwd: string
}

/** What the look found of the run's overseer, and what it does about it. */
interface Supervised {
  readonly now: OverseerNow
  readonly trouble?: Trouble
  /** To interrupt, or, once no turn runs, to tell to go on. */
  readonly rescue?: { readonly row: SessionRow; readonly step: 'interrupt' | 'tell' }
  /** To stop: it did not go on. */
  readonly stop?: SessionRow
}

/** What is new to say of an overseer that cannot work. */
interface Announced {
  readonly told?: NonNullable<RunWatch['told']>
  readonly log?: Trouble
  readonly push?: Trouble
  /** One works again: the notice goes. */
  readonly works?: true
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

const NOT_DELIVERED = 'The answer could not be delivered to the session.'
const NOT_DECIDED = 'The overseer did not decide it in time.'
const NO_OVERSEER = 'There was no overseer to decide it.'
const NO_PLAN = 'The overseer’s plan is used up, so it could not decide it.'

/** What Podium does about it, as the log and the notice go on after the reason. */
const THEN: Readonly<Record<TroubleKind, string>> = {
  stuck: 'Podium interrupted it, and starts another if that does not help.',
  plan: 'Podium lets it go on when the plan resets.',
  gone: 'What waits is kept for you.',
}
const troubleText = ({ why, kind }: Trouble): string =>
  `No Overseer works now: ${why}. ${THEN[kind]}`

/** What the log and the person hear of `trouble`: each kind once, until an overseer worked for a
 *  while. A stuck one that goes on by the next look is not worth a push. */
export function announce(
  trouble: Trouble | undefined,
  before: Trouble | undefined,
  told: RunWatch['told'],
  works: boolean,
  now: number,
): Announced {
  if (trouble === undefined) {
    if (told === undefined) return {}
    const { ableSince, ...kinds } = told
    if (!works) return { told: kinds }
    if (ableSince === undefined) return { told: { ...told, ableSince: now }, works: true }
    return now - ableSince >= WELL_AFTER_MS ? {} : { told }
  }
  const { logged, pushed } = told ?? { logged: [], pushed: [] }
  const { kind } = trouble
  const log = !logged.includes(kind)
  const push =
    !pushed.includes(kind) &&
    // One that hangs is told to go on first: only when that did not help is it worth a push.
    (kind !== 'stuck' || (before?.toldAt !== undefined && pushed.length === 0))
  return {
    told: {
      logged: log ? [...logged, kind] : logged,
      pushed: push ? [...pushed, kind] : pushed,
    },
    ...(log ? { log: trouble } : {}),
    ...(push ? { push: trouble } : {}),
  }
}

/** The person's words of now, as they are stored. */
const wordsOf = (chosen: ReadonlyMap<string, unknown>): OverseerWords => {
  const text = (key: string): string => {
    const value = chosen.get(key)
    return typeof value === 'string' ? value.trim() : ''
  }
  return {
    policy: awayPolicyFrom(chosen),
    thisTime: text('away.thisTime.instructions'),
    standing: text('away.instructions'),
    until: text(AWAY_UNTIL_PREFERENCE),
  }
}
const digestOf = ({ policy, thisTime, standing, until }: OverseerWords): string =>
  createHash('sha256')
    .update(JSON.stringify([Object.entries(policy).sort(), thisTime, standing, until]))
    .digest('hex')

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

    const words = wordsOf(await this.store.settings.userPreferences.getFor(this.userId))
    const { policy } = words
    const watch: RunWatch | undefined =
      run && (this.state.run?.runId === run.id ? this.state.run : { runId: run.id })
    const kept = run ? await this.store.overseer.openItems(run) : []
    const held = new Set(kept.map((item) => item.promptId))
    let accepted = 0
    /** What the overseer decides, what waits for the person, and why. */
    const forOverseer: AwayPrompt[] = []
    const toHold: { prompt: AwayPrompt; why: string }[] = []
    /** The overseer's own prompts, which never wait for the person. */
    const own = new Set<string>()
    let unanswerable: string | undefined
    for (const prompt of prompts) {
      const { row } = prompt
      if (row.id === overseerId && 'ask' in prompt) {
        own.add(prompt.id)
        const why = await this.answerOwn(prompt.ask, row, policy, run, now)
        unanswerable ??= why
        continue
      }
      if (held.has(prompt.id)) continue
      if ('ask' in prompt) {
        const { ask } = prompt
        const { by, why } = decisionOn(prompt, policy)
        if (by === 'hold') toHold.push({ prompt, why: why ?? '' })
        else if (by === 'overseer') forOverseer.push(prompt)
        else {
          const step = await acceptStep(this.store, ask.id, now)
          if (step.do === 'give-up') forOverseer.push(prompt)
          else if (step.do === 'answer' && accepted < ACCEPTED_PER_LOOK) {
            accepted++
            await this.guarded('answer a prompt', row.id, async () => {
              const answer = recommendedAnswer(specOf(ask))
              if (answer) await this.answer(ask, answer, step, row, run, now, 'accepted')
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
      if (item.promptId && (!open.has(item.promptId) || own.has(item.promptId)))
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
    const trouble = watch?.trouble?.sessionId === run?.sessionId ? watch?.trouble : undefined
    const supervised: Supervised = run
      ? await this.supervise(run, running, unanswerable, trouble, now)
      : { now: {} }
    const overseer = former ?? supervised.now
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
      : {
          reports: this.state.reports,
          prompts: this.state.prompts,
          ...(watch ? { run: watch } : {}),
        }
    return await this.finish(before, async () => {
      const announced = announce(
        supervised.trouble,
        trouble,
        watch?.told,
        supervised.now.sessionId !== undefined,
        now,
      )
      let heard = watch?.words
      let given = watch?.given
      if (trouble?.told && supervised.now.sessionId) await this.takeBackTold(trouble.told)
      const left = run && (await this.carryOut(run, supervised, announced, now))
      const kept = run && (supervised.stop || overseer.place) && (await this.over(run, given, now))
      if (run && overseer.place) {
        const unread = wordsThatFit(kept || [])
        const started = await this.startOverseer(run, overseer.place, told.due, words, unread, now)
        if (started) {
          heard = { sessionId: started, digest: digestOf(words) }
          given = { sessionId: started, entries: unread.given.map((entry) => entry.id) }
        }
      } else if (overseer.sessionId) {
        const digest = digestOf(words)
        if (run && (heard?.sessionId !== overseer.sessionId || heard.digest !== digest)) {
          await this.tellOverseer(overseer.sessionId, `words\u0000${now}`, wordsBody(words))
          heard = { sessionId: overseer.sessionId, digest }
        }
        if (told.due.length > 0)
          await this.tellOverseer(overseer.sessionId, `report\u0000${now}`, reportBody(told.due))
        if (asked.fresh.length + asked.again.length > 0)
          await this.tellOverseer(
            overseer.sessionId,
            `prompts\u0000${now}`,
            promptsBody(
              asked.fresh.map((prompt) => promptLines(prompt)),
              asked.again.map((prompt) => promptLines(prompt)),
            ),
          )
      }
      if (run && overseer.sessionId)
        await sendKeptWords(this.ports, this.services.away.writer, run, given, now)
      return {
        ...(former ? { overseer: this.state.overseer } : {}),
        reports: told.reports,
        prompts: asked.prompts,
        ...(run
          ? {
              run: {
                runId: run.id,
                ...(heard ? { words: heard } : {}),
                ...(left ? { trouble: left } : {}),
                ...(given ? { given } : {}),
                ...(announced.told ? { told: announced.told } : {}),
              },
            }
          : {}),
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
    if (overseer.unable) return { ...NOTHING_ASKED, toHold: withWhy(prompts, overseer.unable) }
    if (overseer.paused) return { ...NOTHING_ASKED, prompts: this.state.prompts }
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

  /** A prompt of the overseer's own: allowed once or refused. Why it cannot be answered, if so. */
  private async answerOwn(
    ask: InteractionRow,
    row: SessionRow,
    policy: AwayPolicy,
    run: OverseerRunRow | undefined,
    now: number,
  ): Promise<string | undefined> {
    const own = ownAnswer(row, ask, policy)
    if (own === undefined) return `it asks what Podium cannot answer (${ownPromptText(row, ask)})`
    const step = await acceptStep(this.store, ask.id, now)
    if (step.do === 'give-up')
      return `Podium’s answer does not reach it (${ownPromptText(row, ask)})`
    if (step.do === 'answer')
      await this.guarded('answer the overseer’s own prompt', row.id, async () => {
        const kind = own.refused ? 'noted' : 'accepted'
        await this.answer(ask, own.answer, step, row, run, now, kind)
      })
    return undefined
  }

  private async answer(
    ask: InteractionRow,
    answer: InteractionAnswer,
    step: { effectId: string; attempt: number },
    row: SessionRow,
    run: OverseerRunRow | undefined,
    now: number,
    kind: 'accepted' | 'noted',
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
      await this.log(run, now, row, answeredText(specOf(ask), answer), ask.id, kind)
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
  ): Promise<(Pick<OverseerNow, 'sessionId'> & { place?: undefined }) | undefined> {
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
    if (open && open.handoverAskedAt === null && !(await this.isNewTime(open))) return open
    return await this.ctx.checkpoint(async () => {
      if (open) {
        await this.closeRun(open, now)
        await overseerWorks(this.store, this.userId)
      }
      const at = new Date(now).toISOString()
      const run = await this.store.overseer.openOrGetRun(this.userId, at)
      await takeNote(this.store, run, at)
      return run
    })
  }

  /** The run has no overseer any more, and the person turned away mode on after that: they left
   *  again within one look, and a new time away has starts of its own. */
  private async isNewTime(run: OverseerRunRow): Promise<boolean> {
    const trouble = this.state.run?.runId === run.id ? this.state.run.trouble : undefined
    if (trouble?.kind !== 'gone' || run.starts < OVERSEER_STARTS) return false
    const chosen = await this.store.settings.userPreferences.chosenAt(this.userId, AWAY_PREFERENCE)
    return chosen !== undefined && Date.parse(chosen) > trouble.at
  }

  /** Whether the run's overseer is able to work, and what to do when it is not. `before`: what the
   *  last look found of this same session. */
  private async supervise(
    run: OverseerRunRow,
    running: readonly SessionRow[],
    unanswerable: string | undefined,
    before: Trouble | undefined,
    now: number,
  ): Promise<Supervised> {
    const { sessionId } = run
    if (sessionId === null) return await this.another(run, running, now)
    if (before?.kind === 'gone' && run.starts >= OVERSEER_STARTS)
      return { now: { unable: NO_OVERSEER }, trouble: before }
    const stored = await this.store.sessions.getSession(sessionId)
    if (stored === undefined && this.isStarting(run, now)) return { now: {} }
    const row = stored && this.isMine(stored) ? stored : undefined
    const found =
      row &&
      (await diagnose({
        store: this.store,
        services: this.services,
        row,
        unanswerable,
        before,
        now,
      }))
    if (found?.kind === 'plan')
      return {
        now: { unable: NO_PLAN },
        trouble: { ...found, sessionId, at: before?.kind === 'plan' ? before.at : now },
      }
    if (row === undefined || row.status === 'exited') return await this.another(run, running, now)
    const paused = { paused: true } as const
    if (before?.kind === 'stuck' && before.toldAt === undefined) {
      // Interrupted. However it looks now, it has to hear why its turn ended.
      const command = before.interrupt && (await this.store.machineCommands.get(before.interrupt))
      if (!command || isMachineCommandEnded(command.state as MachineCommandState))
        return {
          now: paused,
          trouble: { ...before, toldAt: now },
          rescue: { row, step: 'tell' },
        }
      if (now - before.at < RESCUE_TAKES_MS) return { now: paused, trouble: before }
    } else if (found === undefined) return { now: { sessionId } }
    else if (before?.kind !== 'stuck') {
      const trouble: Trouble = { ...found, sessionId, at: now }
      // A turn that failed is over: an interrupt could only meet the next one.
      return row.status === 'live' &&
        !row.handoffTargetMachineId &&
        row.agentState?.phase !== 'errored'
        ? { now: paused, trouble, rescue: { row, step: 'interrupt' } }
        : { now: paused, trouble: { ...trouble, toldAt: now }, rescue: { row, step: 'tell' } }
    } else if (now - (before.toldAt ?? before.at) < RESCUE_TAKES_MS)
      return { now: paused, trouble: before }
    const next = await this.another(run, running, now)
    // With no machine to start one on, the stuck one stays: it may yet go on.
    return next.offline
      ? { now: paused, trouble: before }
      : { now: next.now, stop: row, ...(next.trouble ? { trouble: next.trouble } : {}) }
  }

  /** The next start of the run, or none: three have been, or there is nowhere to start one. */
  private async another(
    run: OverseerRunRow,
    running: readonly SessionRow[],
    now: number,
  ): Promise<Supervised & { readonly offline?: true }> {
    const gone = (why: string): Supervised => ({
      now: { unable: NO_OVERSEER },
      trouble: { kind: 'gone', sessionId: run.sessionId, why, at: now },
    })
    if (run.starts >= OVERSEER_STARTS)
      return gone(`Podium started ${OVERSEER_STARTS} this time and none works any more`)
    const place = await this.overseerPlace(running)
    if (place === undefined) return gone('Podium knows no project folder to start one in')
    if (place !== 'offline') return { now: { place } }
    // A machine that is only connecting, as after a server restart, is no reason to call the person.
    return now - Date.parse(run.startedAt) < START_TAKES_MS
      ? { now: {}, offline: true }
      : {
          ...gone('no machine with a project of yours is connected; Podium starts one when one is'),
          offline: true,
        }
  }

  /** What the look decided about an overseer that cannot work, in its last write. The answer: the
   *  trouble as it is after that. */
  private async carryOut(
    run: OverseerRunRow,
    { rescue, stop, trouble }: Supervised,
    { log: logged, push, works }: Announced,
    now: number,
  ): Promise<Trouble | undefined> {
    if (logged)
      await this.store.overseer.append(
        run,
        { kind: 'noted', body: troubleText(logged), sessionId: logged.sessionId },
        new Date(now).toISOString(),
      )
    if (push)
      await noOverseerWorks(this.store, this.userId, {
        sessionId: push.sessionId,
        why: `${push.why.charAt(0).toUpperCase()}${push.why.slice(1)}. ${THEN[push.kind]}`,
      })
    if (works) await overseerWorks(this.store, this.userId)
    if (stop) {
      await this.dismiss(stop.id)
      await this.wish(stop.id, 'stopped')
    }
    if (!rescue || !trouble) return trouble
    const { row, step } = rescue
    if (step === 'interrupt') {
      const turn = row.agentState?.turnStartedAt
      const waiting = await this.store.messages.listOpenBoundTo([row.id])
      const command = await createInterruptCommand(this.store, {
        sessionId: row.id,
        machineId: row.machineId,
        onBehalfOf: this.userId,
        now,
        ...(turn ? { turn } : {}),
      })
      return { ...trouble, interrupt: command.id, waited: waiting.map((message) => message.id) }
    }
    // The turn it hung in is over, and with it the dialog that turn had open: left asking, it would
    // count as stuck however well it works. After an interrupt that failed, the dialog may be there.
    const ended =
      trouble.interrupt && (await this.store.machineCommands.get(trouble.interrupt))?.state
    if (ended === 'succeeded') await closeInteractionsOfSession(this.store, row.id)
    // The person's switch for it is on: `continue` is typed already, again and again.
    if (
      isRetryableErrored(row.agentState ?? undefined) &&
      (await this.store.settings.getSettingsFor(this.userId)).autoContinue.enabled
    )
      return trouble
    const lost = (await this.store.messages.getMessages(trouble.waited ?? [])).filter(
      (message) => message.deliveryStatus === 'cancelled',
    )
    // It answers the error, as auto-continue does: no other message is typed into a session whose
    // turn failed.
    const told = await this.tellOverseer(
      row.id,
      `stuck\u0000${now}`,
      stuckBody(trouble.why),
      AUTO_CONTINUE_SENDER,
    )
    const others = lost.filter((message) => message.fromKind !== 'operator')
    if (others.length > 0)
      await this.tellOverseer(
        row.id,
        `lost\u0000${now}`,
        lostBody(others.map((message) => message.body)),
      )
    for (const message of lost)
      if (message.fromKind === 'operator')
        await sendAgain(this.ports, this.services.away.writer, this.userId, message)
    return { ...trouble, told }
  }

  /** It works again, by another message than the one that told it to go on: that one is dropped. */
  private async takeBackTold(told: string): Promise<void> {
    const message = await this.store.messages.getMessage(told)
    if (message && isMessagePending(message.deliveryStatus))
      await this.services.messages.cancel(this.services.away.writer, told)
  }

  /** The session of a run is over. What the person wrote and it never read is the answer; what else
   *  waits for it ends here: a message left open would wake it again. */
  private async over(
    run: OverseerRunRow,
    given: RunWatch['given'],
    now: number,
  ): Promise<OverseerEntryRow[]> {
    const kept = await keepUnread(this.store, run, given, new Date(now).toISOString())
    const { sessionId } = run
    if (sessionId === null) return kept
    await this.services.away.writer.commit({
      write: async (scope) =>
        await this.services.messages.failMessagesToRemovedSessions(scope, [sessionId]),
    })
    await this.store.sync.deleteQueuedMessagesForSession(sessionId)
    return kept
  }

  /** An overseer that is done watches nothing and asks nobody anything any more. */
  private async dismiss(sessionId: string): Promise<void> {
    await endMonitorsOf(this.services.monitors.delivery, sessionId)
    await closeInteractionsOfSession(this.store, sessionId as SessionId)
  }

  /** Stop or park a session, as Podium. */
  private async wish(sessionId: SessionId, desired: 'stopped' | 'hibernated'): Promise<void> {
    await this.services.away.writer.commit({
      write: async (scope) =>
        await this.services.sessionRows.wish(scope, sessionId, desired, {
          user: null,
          agent: null,
        }),
    })
  }

  private isStarting(run: OverseerRunRow, now: number): boolean {
    return run.sessionStartedAt !== null && now - Date.parse(run.sessionStartedAt) < START_TAKES_MS
  }

  /** The project of the session used last, at its root: the overseer edits nothing, and a folder
   *  of another task's worktree would make it part of that task. Never in the cloud: it would keep
   *  the machine awake, which costs money, or be put to sleep with it. */
  private async overseerPlace(
    running: readonly SessionRow[],
  ): Promise<Place | 'offline' | undefined> {
    const known = await this.store.repos.listRepos()
    if (known.length === 0) return undefined
    // A start on a machine that is away would wait for it, and count.
    const connected = await this.services.machines.connectedSet()
    const cloud = new Set(
      (await this.store.cloudMachines.ofMachines(known.map((repo) => repo.machineId))).map(
        (machine) => machine.machineId,
      ),
    )
    const repos = known.filter(
      (repo) => connected.has(repo.machineId) && !cloud.has(repo.machineId),
    )
    const byUse = [...running].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
    for (const row of byUse) {
      const root = repos
        .filter((repo) => repo.machineId === row.machineId)
        .filter((repo) => isMachinePathWithinRoot(repo.path, row.cwd))
        .sort((a, b) => b.path.length - a.path.length)[0]
      if (root) return { machineId: row.machineId, cwd: root.path }
    }
    const first = repos[0]
    return first ? { machineId: first.machineId, cwd: first.path } : 'offline'
  }

  private async startOverseer(
    run: OverseerRunRow,
    place: Place,
    waiting: readonly Stopped[],
    words: OverseerWords,
    unread: ReturnType<typeof wordsThatFit>,
    now: number,
  ): Promise<SessionId | undefined> {
    const start = run.starts + 1
    const sessionId = derivedSessionId(`away-overseer\u0000${run.id}\u0000${start}`)
    // First the run: one that ended since the look read it starts nothing.
    const started = await this.store.overseer.startSession(
      run.id,
      sessionId,
      new Date(now).toISOString(),
    )
    if (started === undefined) return undefined
    // The one it replaces is gone for good, and its monitors with it.
    if (run.sessionId) await this.dismiss(run.sessionId)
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
        words,
        unread,
        handover: (await this.store.overseer.lastHandover(this.userId))?.handover ?? undefined,
        log: start > 1 ? await this.store.overseer.entries(run, LOG_FOR_RESTART) : [],
        start,
      }),
    })
    return sessionId
  }

  private async tellOverseer(
    sessionId: SessionId,
    about: string,
    body: string,
    sender = AWAY_SENDER,
  ): Promise<string> {
    const messageId = derivedMessageId(`away-overseer\u0000${sessionId}\u0000${about}`)
    await this.services.messages.sendInTransaction(
      this.services.away.writer,
      { kind: 'system', name: sender },
      {
        messageId,
        to: { kind: 'session', id: sessionId },
        kind: 'message',
        urgency: 'next-turn',
        lifecycle: 'wake',
        body,
      },
    )
    return messageId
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
    if (asked === null) await overseerWorks(this.store, this.userId)
    // Its start is on the way: it is parked when it is there. It has done nothing to hand over.
    if (session === undefined && this.isStarting(run, now)) return false
    const canAnswer =
      session !== undefined &&
      session.status !== 'exited' &&
      this.isMine(session) &&
      // Stopped for good because it hung: it would only be woken again.
      this.state.run?.trouble?.kind !== 'gone'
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

  private async handoverOf(run: OverseerRunRow): Promise<string> {
    const entries = await this.store.overseer.entries(run)
    return handoverFromLog(entries, await namesIn(this.store, entries))
  }

  /** Close a run, with a handover from its log when it has none, and park its session. */
  private async closeRun(run: OverseerRunRow, now: number): Promise<void> {
    const watch = this.state.run?.runId === run.id ? this.state.run : undefined
    const kept = await this.over(run, watch?.given, now)
    await returnKeptWords(this.store, run, kept, new Date(now).toISOString())
    if (run.handover === null)
      await this.store.overseer.writeHandover(run.id, await this.handoverOf(run), 'log')
    await this.store.overseer.endRun(run.id, new Date(now).toISOString())
    if (run.sessionId) await this.dismiss(run.sessionId)
    const session = run.sessionId ? await this.store.sessions.getSession(run.sessionId) : undefined
    if (session === undefined || session.status === 'exited') return
    if (session.lifecycle?.desired === 'stopped') return
    await this.wish(session.id, 'hibernated')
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
