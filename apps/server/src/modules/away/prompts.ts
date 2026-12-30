/**
 * ONE PROMPT OR OFFER THAT WAITS WHILE ITS PERSON IS AWAY (POD-156): its id, who decides on it,
 * how the overseer is told of it, what an answer means, and the entry that keeps it for the
 * person. The look (`away-mode.ts`) and the overseer's commands (`prompt-sync-write.ts`) share it,
 * so a prompt the look would hold is one the overseer cannot answer.
 */
import {
  type AwayPolicy,
  isUsageLimitText,
  OVERSEER_ANSWER_IN_SESSION,
  offerPromptId,
  type SessionId,
  type UserId,
  usageLimitStop,
} from '@podium/model'
import type { InteractionAnswer, InteractionAskSpec } from '@podium/protocol'
import { derivedEffectId, derivedMessageId } from '../../message-ids'
import type { SessionStore } from '../../store'
import type { EffectRow } from '../../store/effects'
import type { InteractionRow } from '../../store/interactions'
import type { OverseerRunRow } from '../../store/overseer'
import type { OfferRecord, SessionRow } from '../../store/types'
import { describeAsk, resolveAnswerText } from '../interactions/answers'
import { podiumCanAnswer } from '../interactions/service'
import {
  type PresentRow,
  presentRowOf,
  presentRows,
  type SessionPresent,
} from '../live-readings/session-now'
import {
  type AwayDecision,
  awayPolicyFrom,
  decideOffer,
  decideOwnPrompt,
  decidePrompt,
} from './policy'
import { recommendedAction, recommendedAnswer } from './recommended'

/** `agentState` is there wherever the prompt is found by {@link openPrompts} or {@link findPrompt}. */
type PromptRow = SessionRow & Pick<SessionPresent, 'agentState'>

export type AwayPrompt =
  | { readonly id: string; readonly row: PromptRow; readonly ask: InteractionRow }
  | { readonly id: string; readonly row: PromptRow; readonly offer: OfferRecord }

export const specOf = (ask: InteractionRow): InteractionAskSpec =>
  ({ kind: ask.kind, payload: ask.payload }) as InteractionAskSpec

const OFFER_ID = /^offer:([^:]+):(.+)$/

/** The session of an offer's id, and undefined for any other prompt's. */
export const sessionOfOfferId = (id: string): SessionId | undefined =>
  OFFER_ID.exec(id)?.[1] as SessionId | undefined

/** The message that takes an action of an offer: whoever sends it, it is sent once. */
export const offerMessageId = (sessionId: string, offer: Pick<OfferRecord, 'createdAt'>): string =>
  derivedMessageId(`away-offer\u0000${sessionId}\u0000${offer.createdAt}`)

/** What this person's choices are now, those for this time away included. */
export const awayPolicyOf = async (store: SessionStore, userId: UserId): Promise<AwayPolicy> =>
  awayPolicyFrom(await store.settings.userPreferences.getFor(userId))

/** A session whose prompts away mode may touch for this person. */
export const isOwnSession = (row: SessionRow, userId: UserId): boolean =>
  row.ownerUserId === userId && !row.archived && !row.deletedAt

/** Who decides on it. What nothing but the terminal can answer waits for the person. */
export function decisionOn(prompt: AwayPrompt, policy: AwayPolicy): AwayDecision {
  if ('offer' in prompt) return decideOffer(recommendedAction(prompt.offer), policy)
  return onlyInTerminal(prompt.ask) ?? decidePrompt(specOf(prompt.ask), policy, prompt.row.cwd)
}

/** Podium's answer to a prompt of the overseer's OWN, which never waits for the person: allowed once
 *  or refused. Undefined when there is no way to give either. */
export function ownAnswer(
  row: PresentRow,
  ask: InteractionRow,
  policy: AwayPolicy,
): { readonly answer: InteractionAnswer; readonly refused: boolean } | undefined {
  if (onlyInTerminal(ask)) return undefined
  const spec = specOf(ask)
  // What cannot be read counts as hard to undo.
  const readable = typeof ask.payload === 'object' && ask.payload !== null
  if (readable && decideOwnPrompt(spec, policy, row.cwd) === 'accept') {
    const answer = recommendedAnswer(spec)
    return answer ? { answer, refused: false } : undefined
  }
  const answer = refusalOf(spec, readable)
  return answer && { answer, refused: true }
}

const NOT_ITS_OWN = 'An overseer does not do this itself. Go on without it.'
const NOBODY_ANSWERS = 'Nobody is there to answer. Decide it yourself, within your limits.'

function refusalOf(spec: InteractionAskSpec, readable: boolean): InteractionAnswer | undefined {
  switch (spec.kind) {
    case 'permission':
      return { kind: 'permission', decision: 'deny', feedback: NOT_ITS_OWN }
    case 'plan-approval':
      return { kind: 'plan-approval', decision: 'reject', feedback: NOT_ITS_OWN }
    case 'elicitation':
      return { kind: 'elicitation', action: 'decline' }
    case 'login':
      return { kind: 'login', outcome: 'cancelled' }
    case 'question': {
      if (!readable) return undefined
      const read = ownWords(spec.payload.questions, NOBODY_ANSWERS)
      return read && { kind: 'question', selections: read }
    }
    case 'recovery':
      return undefined
  }
}

/** Own words to each question, where each has the row for them. */
function ownWords(
  questions: Extract<InteractionAskSpec, { kind: 'question' }>['payload']['questions'],
  text: string,
): { optionIndices: number[]; text: string }[] | undefined {
  const selections = questions.flatMap((question) =>
    question.otherIndex === undefined || question.previewLayout
      ? []
      : [{ optionIndices: [question.otherIndex], text }],
  )
  return selections.length > 0 && selections.length === questions.length ? selections : undefined
}

/** What an overseer's own prompt asks, short. */
export const ownPromptText = (row: PresentRow, ask: InteractionRow): string =>
  typeof ask.payload === 'object' && ask.payload !== null
    ? firstLine(promptText({ id: ask.id, row, ask }), 160)
    : KINDS[ask.kind]

const onlyInTerminal = (ask: InteractionRow): AwayDecision | undefined =>
  podiumCanAnswer(ask) ? undefined : { by: 'hold', why: 'Podium has no way to answer it.' }

/** The menu of a used-up plan: its rows can buy credits, and the session goes on at the reset
 *  (`sessions/after-limit.ts`). Nobody answers it for the person. */
export function waitsForReset(prompt: AwayPrompt): boolean {
  if ('offer' in prompt) return false
  if (usageLimitStop(prompt.row.agentState)?.menu) return true
  if (prompt.ask.payload === null) return false
  const spec = specOf(prompt.ask)
  return (
    spec.kind === 'question' &&
    spec.payload.questions.some((question) => isUsageLimitText(question.question))
  )
}

export type OpenPrompt = AwayPrompt & { readonly row: PresentRow }

export interface OpenPrompts {
  /** The person's sessions that run or ask something, by id. */
  readonly rows: ReadonlyMap<SessionId, PresentRow>
  /** What somebody can decide now, prompts first. An offer waits behind a prompt of its session. */
  readonly prompts: readonly OpenPrompt[]
  /** The id of everything open, those that cannot be decided now included. */
  readonly open: ReadonlySet<string>
  /** The sessions something is open in. */
  readonly asking: ReadonlySet<string>
}

/** Every open prompt and offer of this person's sessions. A parked session's offer waits as well.
 *  `running`: their sessions that run. What an overseer asks is never the person's: the prompts of
 *  `overseerId` are here for Podium to answer, those of an earlier one and all offers are not. */
export async function openPrompts(
  store: SessionStore,
  userId: UserId,
  running: readonly PresentRow[],
  overseerId?: SessionId | null,
): Promise<OpenPrompts> {
  const asks = await store.interactions.listOpenOwnedBy(userId)
  const offers = await store.sessions.listOffers()
  const rows = new Map(running.map((row) => [row.id, row]))
  const others = [
    ...asks.map((ask) => ask.sessionId),
    ...(Object.keys(offers) as SessionId[]),
  ].filter((id) => !rows.has(id))
  const own = [...(await store.sessions.getSessions([...new Set(others)])).values()].filter((row) =>
    isOwnSession(row, userId),
  )
  for (const row of await presentRows(store, own)) rows.set(row.id, row)

  const prompts: OpenPrompt[] = []
  const open = new Set<string>()
  const asking = new Set<string>()
  for (const ask of asks) {
    const row = rows.get(ask.sessionId)
    if (!row || (row.role && row.id !== overseerId)) continue
    const prompt = { id: ask.id, row, ask }
    open.add(ask.id)
    asking.add(row.id)
    if (!waitsForReset(prompt)) prompts.push(prompt)
  }
  for (const [sessionId, offer] of Object.entries(offers)) {
    const row = rows.get(sessionId as SessionId)
    if (!row || row.id === overseerId || row.role || offer.actions.length === 0) continue
    const id = offerPromptId(row.id, offer.createdAt)
    open.add(id)
    if (asking.has(row.id)) continue
    asking.add(row.id)
    prompts.push({ id, row, offer })
  }
  return { rows, prompts, open, asking }
}

/** The open prompt or offer with this id in one of the person's own sessions. Another member's
 *  is the same answer as none. */
export async function findPrompt(
  store: SessionStore,
  userId: UserId,
  id: string,
): Promise<AwayPrompt | undefined> {
  const ofOffer = sessionOfOfferId(id)
  const ask = ofOffer ? null : await store.interactions.get(id)
  if (!ofOffer && ask?.status !== 'asked') return undefined
  const sessionId = ofOffer ?? (ask?.sessionId as SessionId)
  const row = await presentRowOf(store, sessionId)
  if (!row || !isOwnSession(row, userId)) return undefined
  if (ask) return { id, row, ask }
  const offer = (await store.sessions.offersOf([sessionId]))[sessionId]
  return offer && offerPromptId(sessionId, offer.createdAt) === id ? { id, row, offer } : undefined
}

// ---------------------------------------------------------------------------
// Answers on their way
// ---------------------------------------------------------------------------

/** An answer that was not delivered is sent again at most this often, by either. */
export const ANSWER_ATTEMPTS = 3

/** Podium's own answer, and the overseer's: each attempt has an id of its own. */
export const answerEffectId = (
  by: 'away-answer' | 'overseer-answer',
  askId: string,
  attempt: number,
): string => derivedEffectId(`${by}\u0000${askId}\u0000${attempt}`)

export interface AnswersSent {
  /** The id of the next attempt, or undefined when there is none left. */
  readonly next: { readonly effectId: string; readonly attempt: number } | undefined
  /** One is on its way. */
  readonly pending: boolean
  /** The newest attempt, when it ended and the prompt is open all the same. */
  readonly failed: EffectRow | undefined
}

export async function answersSent(
  store: Pick<SessionStore, 'effects'>,
  by: 'away-answer' | 'overseer-answer',
  askId: string,
): Promise<AnswersSent> {
  const ids = Array.from({ length: ANSWER_ATTEMPTS }, (_, n) => answerEffectId(by, askId, n))
  const sent = new Map((await store.effects.getMany(ids)).map((effect) => [effect.id, effect]))
  const attempt = ids.findIndex((id) => !sent.has(id))
  const newest = sent.get(ids[(attempt === -1 ? ids.length : attempt) - 1] ?? '')
  const pending = newest !== undefined && newest.finishedAt === undefined
  return {
    next: attempt === -1 ? undefined : { effectId: ids[attempt] as string, attempt },
    pending,
    failed: pending ? undefined : newest,
  }
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

export const firstLine = (text: string, max = 200): string => {
  const line = (text.trim().split('\n')[0] ?? '').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** All of it on one line, cut with a mark: a command's second line may be the one that matters. */
const onOneLine = (text: string, max: number): string => firstLine(text.replace(/\s+/g, ' '), max)

const KINDS: Readonly<Record<InteractionAskSpec['kind'], string>> = {
  question: 'Question',
  'plan-approval': 'Plan to approve',
  permission: 'Tool permission',
  recovery: 'How to go on after a failure',
  elicitation: 'Form',
  login: 'Sign-in',
}

/** What waits, in one line. */
export function promptText(prompt: AwayPrompt): string {
  if ('offer' in prompt) return `Offer “${firstLine(prompt.offer.message)}”`
  const spec = specOf(prompt.ask)
  return `${KINDS[spec.kind]}: ${onOneLine(describeAsk(spec), 600)}`
}

/** The answers there are, numbered from 1 as `--option` takes them; one list per question. None for
 *  a prompt that nothing but its terminal can answer. */
export function choicesOf(prompt: AwayPrompt): readonly (readonly string[])[] {
  if ('offer' in prompt)
    return [
      prompt.offer.actions.map((action) =>
        action.input ? `${action.label} (in your own words)` : action.label,
      ),
    ]
  return podiumCanAnswer(prompt.ask) ? choicesOfSpec(specOf(prompt.ask)) : []
}

/** {@link choicesOf} for a prompt's own content. */
export function choicesOfSpec(spec: InteractionAskSpec): readonly (readonly string[])[] {
  switch (spec.kind) {
    case 'question':
      return spec.payload.questions.map((question) => question.options.map(({ label }) => label))
    case 'permission':
      return [['Allow once', 'Refuse']]
    case 'plan-approval':
      return [['Approve', 'Reject']]
    case 'recovery':
      return [spec.payload.offered]
    case 'elicitation':
      return [['Decline']]
    case 'login':
      return []
  }
}

/** All of a call the one line above cannot hold. As JSON: an agent's line breaks in it start no
 *  line of ours. */
function wholeCall(prompt: AwayPrompt, whole: boolean): string[] {
  if ('offer' in prompt || prompt.ask.kind !== 'permission') return []
  const { input, inputCut } = (
    specOf(prompt.ask) as Extract<InteractionAskSpec, { kind: 'permission' }>
  ).payload
  if (input === undefined) return []
  if (!whole) return ['  (not all of it: read the rest with `podium overseer prompts` first)']
  return [
    `  all of it: ${JSON.stringify(input)}`,
    ...(inputCut ? ['  (more was cut off: refuse it, or hold it)'] : []),
  ]
}

/** The prompt as the overseer is told of it. What an agent wrote in it is cut to size, unless the
 *  `whole` call is asked for. */
export function promptLines(prompt: AwayPrompt, whole = false): string[] {
  const { row } = prompt
  const name = row.name || row.title
  const title = name ? ` ("${firstLine(name, 80)}")` : ''
  const task = row.issueId ? `, task ${row.issueId}` : ''
  if ('offer' in prompt)
    return [
      `- ${prompt.id}: ${promptText(prompt)}`,
      `  session ${row.id}${title}${task}`,
      ...prompt.offer.actions.map(
        (action, n) =>
          `  ${n + 1}) ${action.label}${action.input ? ' (needs --text)' : ''}: ${onOneLine(action.prompt, 300)}`,
      ),
    ]
  const questions =
    prompt.ask.kind === 'question'
      ? (specOf(prompt.ask) as Extract<InteractionAskSpec, { kind: 'question' }>).payload.questions
      : []
  return [
    `- ${prompt.id}: ${promptText(prompt)}`,
    ...wholeCall(prompt, whole),
    `  session ${row.id}${title}${task}`,
    ...choicesOf(prompt).flatMap((options, at) => [
      ...(questions.length > 1 ? [`  ${firstLine(questions[at]?.question ?? '', 300)}`] : []),
      ...(options.length > 0
        ? [`  ${options.map((option, n) => `${n + 1}) ${firstLine(option, 120)}`).join('  ')}`]
        : ['  (no options: answer with --text)']),
    ]),
  ]
}

/** What an answer did, as the log says it. */
export function answeredText(spec: InteractionAskSpec, answer: InteractionAnswer): string {
  if (spec.kind === 'question' && answer.kind === 'question') {
    return spec.payload.questions
      .map((question, at) => {
        const selection = answer.selections[at]
        const chosen = (selection?.optionIndices ?? []).flatMap(
          (index) => question.options[index - 1]?.label ?? [],
        )
        return `“${firstLine(question.question)}”: ${firstLine(selection?.text ?? chosen.join(', '))}`
      })
      .join('\n')
  }
  if (spec.kind === 'permission' && answer.kind === 'permission')
    return `${answer.decision === 'deny' ? 'Refused' : 'Allowed once'}: ${onOneLine(describeAsk(spec), 600)}`
  if (answer.kind === 'plan-approval')
    return answer.decision === 'approve'
      ? 'Approved its plan'
      : `Rejected its plan${answer.feedback ? `: ${firstLine(answer.feedback)}` : ''}`
  if (answer.kind === 'recovery') return `How to go on: ${answer.choice}`
  const what = spec.kind === 'login' ? 'a sign-in' : 'a form'
  const given =
    (answer.kind === 'login' && answer.outcome === 'completed') ||
    (answer.kind === 'elicitation' && answer.action === 'accept')
  return `${given ? 'Answered' : 'Refused'} ${what}`
}

// ---------------------------------------------------------------------------
// The overseer's answer
// ---------------------------------------------------------------------------

export interface GivenAnswer {
  /** One number for each question, from 1. */
  readonly options?: readonly number[] | undefined
  readonly text?: string | undefined
}

type Read = { ok: true; answer: InteractionAnswer } | { ok: false; message: string }

/** The answer the overseer's words mean. Never a lasting grant. */
export function answerFrom(spec: InteractionAskSpec, given: GivenAnswer): Read {
  const { text } = given
  const refuse = (message: string): Read => ({ ok: false, message })
  if (given.options === undefined) {
    if (text === undefined) return refuse('give an answer: --option <n> or --text "…"')
    if (spec.kind === 'question' && spec.payload.questions.every((q) => q.options.length === 0)) {
      // Only the row for the person's own words: `resolveAnswerText` reads labels.
      const selections = ownWords(spec.payload.questions, text)
      return selections
        ? { ok: true, answer: { kind: 'question', selections } }
        : refuse('this question takes no text from here; hold it for the person')
    }
    const read = resolveAnswerText(spec, text)
    if (!read.ok) return read
    if (read.answer.kind === 'permission' && read.answer.decision === 'allow-always')
      return refuse('allow it once, or refuse it')
    if (read.answer.kind === 'plan-approval' && read.answer.decision === 'approve')
      return { ok: true, answer: { kind: 'plan-approval', decision: 'approve' } }
    return read
  }
  const lists = optionCounts(spec)
  if (given.options.length !== lists.length)
    return refuse(`give one --option for each of its ${lists.length} question(s), in order`)
  for (const [at, option] of given.options.entries())
    if (option < 1 || option > (lists[at] ?? 0)) return refuse(`there is no option ${option}`)
  const [option] = given.options
  const feedback = text ? { feedback: text } : {}
  switch (spec.kind) {
    case 'question':
      if (text !== undefined) return refuse('give an option or your own text, not both')
      return {
        ok: true,
        answer: {
          kind: 'question',
          selections: given.options.map((n) => ({ optionIndices: [n] })),
        },
      }
    case 'permission':
      return {
        ok: true,
        answer:
          option === 1
            ? { kind: 'permission', decision: 'allow-once' }
            : { kind: 'permission', decision: 'deny', ...feedback },
      }
    case 'plan-approval':
      return {
        ok: true,
        answer:
          option === 1
            ? { kind: 'plan-approval', decision: 'approve' }
            : { kind: 'plan-approval', decision: 'reject', ...feedback },
      }
    case 'recovery': {
      const choice = spec.payload.offered[(option ?? 1) - 1]
      return choice ? { ok: true, answer: { kind: 'recovery', choice } } : refuse('no such option')
    }
    case 'elicitation':
      return { ok: true, answer: { kind: 'elicitation', action: 'decline' } }
    case 'login':
      return refuse('a sign-in waits for the person')
  }
}

/** How many options each question of a prompt has. */
function optionCounts(spec: InteractionAskSpec): number[] {
  switch (spec.kind) {
    case 'question':
      return spec.payload.questions.map((question) => question.options.length)
    case 'recovery':
      return [spec.payload.offered.length]
    case 'elicitation':
      return [1]
    default:
      return [2]
  }
}

// ---------------------------------------------------------------------------
// Kept for the person
// ---------------------------------------------------------------------------

/** How the person can answer an entry that stands for this prompt. */
export function wayToAnswer(prompt: AwayPrompt): {
  readonly needs: string
  readonly options: readonly string[] | null
} {
  const options = choicesOf(prompt)
  return {
    needs:
      'offer' in prompt || podiumCanAnswer(prompt.ask)
        ? 'Your answer.'
        : OVERSEER_ANSWER_IN_SESSION,
    // Several questions have no one list of answers.
    options: options.length === 1 ? (options[0] ?? null) : null,
  }
}

/** Keep a prompt for the person: one open entry of the run, once. In the caller's transaction. */
export async function holdPrompt(
  store: Pick<SessionStore, 'overseer'>,
  run: OverseerRunRow,
  prompt: AwayPrompt,
  why: string,
  now: number,
): Promise<void> {
  if ((await store.overseer.openItems(run)).some((item) => item.promptId === prompt.id)) return
  await store.overseer.append(
    run,
    {
      kind: 'held',
      state: 'open',
      body: promptText(prompt),
      why,
      ...wayToAnswer(prompt),
      sessionId: prompt.row.id,
      issueId: prompt.row.issueId ?? null,
      promptId: prompt.id,
    },
    new Date(now).toISOString(),
  )
}
