/**
 * WHAT A PERSON SAYS TO THEIR OVERSEER (POD-163), without ending away mode.
 *
 * A MESSAGE is an `asked` entry of the run and the person's own words to the overseer's session.
 * With no overseer to hear it, it is kept: during a run as an open entry, which the look sends once
 * a session is there ({@link sendKeptWords}); while the person is present in {@link NOTE_PREFERENCE},
 * which the next run takes ({@link takeNote}).
 *
 * AN ANSWER to an item goes where the item came from: a prompt's or an offer's item answers that
 * prompt or offer as the person, any other goes to the overseer as the person's words, and to the
 * item's own session once no overseer is left.
 */
import {
  AWAY_NOTE_MAX_CHARS,
  actorUser,
  asSessionId,
  type SessionId,
  type UserId,
} from '@podium/model'
import type { InteractionAskSpec } from '@podium/protocol'
import type { LedgerWriter } from '@podium/sync'
import type { ApiServices } from '../../api-services'
import { derivedEffectId, derivedMessageId } from '../../message-ids'
import type { SessionStore } from '../../store'
import type { OverseerEntryRow, OverseerRunRow } from '../../store/overseer'
import { isAwayNow } from '../away/actor'
import { answerFrom, choicesOfSpec, firstLine } from '../away/prompts'
import { overseerEntryWireOf } from '../away/records'
import { troubleOf } from '../away/watch-state'
import { SESSION_ANSWER_KIND } from '../interactions/answer-submit'
import { resolveAnswerText } from '../interactions/answers'
import { podiumCanAnswer } from '../interactions/service'
import { SyncWriteRefused } from '../sync-write/entry'

/** What the person wrote while no run was open, for the next overseer; empty or absent: nothing. */
export const NOTE_PREFERENCE = 'away.note'

export interface PersonPorts {
  readonly store: SessionStore
  readonly services: Pick<ApiServices, 'messages' | 'effects'>
}
type Writer = Pick<LedgerWriter, 'commit'>

const conflict = (message: string) => new SyncWriteRefused({ kind: 'conflict', message })

async function sendAsPerson(
  { services }: PersonPorts,
  writer: Writer,
  user: UserId,
  to: SessionId,
  about: string,
  body: string,
): Promise<void> {
  await services.messages.sendInTransaction(
    writer,
    {
      kind: 'operator',
      attribution: { actor: actorUser(user), onBehalfOf: user },
      delegationRef: null,
    },
    {
      messageId: derivedMessageId(`overseer-person\u0000${about}`),
      to: { kind: 'session', id: to },
      kind: 'message',
      urgency: 'next-turn',
      lifecycle: 'wake',
      body,
    },
  )
}

/** The session of a run that can still be told something. */
async function listener(store: SessionStore, run: OverseerRunRow): Promise<SessionId | undefined> {
  if (run.sessionId === null || run.handoverAskedAt !== null || run.endedAt !== null)
    return undefined
  const session = await store.sessions.getSession(run.sessionId)
  if (!session || session.status === 'exited' || session.archived || session.deletedAt)
    return undefined
  // The last one hung and was stopped: words would only wake it.
  const trouble = await troubleOf(store, run.ownerUserId, run.id)
  return trouble?.kind === 'gone' ? undefined : session.id
}

const noteOf = async (store: SessionStore, user: UserId): Promise<string> => {
  const note = await store.settings.preferenceFor(user, NOTE_PREFERENCE)
  return typeof note === 'string' ? note : ''
}

const saveNote = async (store: SessionStore, user: UserId, note: string, at: string) =>
  await store.settings.applyPreferencePatch(user, { [NOTE_PREFERENCE]: note }, at)

/** `heard`: an overseer has it. `kept`: the next one gets it. */
export async function writeToOverseer(
  ports: PersonPorts,
  writer: Writer,
  user: UserId,
  text: string,
): Promise<{ outcome: 'heard' | 'kept'; entryId?: string }> {
  const { store } = ports
  const at = new Date().toISOString()
  const run = await store.overseer.openRun(user)
  if (run === undefined || run.handoverAskedAt !== null || !(await isAwayNow(store, user))) {
    const note = [await noteOf(store, user), text].filter(Boolean).join('\n\n')
    if (note.length > AWAY_NOTE_MAX_CHARS)
      throw new SyncWriteRefused({
        kind: 'invalid',
        message: `the note for the next overseer is full (${AWAY_NOTE_MAX_CHARS} characters)`,
      })
    await saveNote(store, user, note, at)
    return { outcome: 'kept' }
  }
  const entry = await store.overseer.append(run, { kind: 'asked', body: text, state: 'open' }, at)
  const heard = await sendKept(ports, writer, run, [entry], at)
  return { outcome: heard ? 'heard' : 'kept', entryId: entry.id }
}

async function sendKept(
  ports: PersonPorts,
  writer: Writer,
  run: OverseerRunRow,
  entries: readonly OverseerEntryRow[],
  at: string,
): Promise<boolean> {
  const to = await listener(ports.store, run)
  if (to === undefined) return false
  for (const entry of entries) {
    await sendAsPerson(ports, writer, run.ownerUserId, to, entry.id, entry.body)
    await ports.store.overseer.settle(entry.id, { state: 'cleared', answer: null, at })
  }
  return true
}

const keptWords = async (store: SessionStore, run: OverseerRunRow) =>
  (await store.overseer.openItems(run)).filter((entry) => entry.kind === 'asked')

/** The look's: what no session could hear yet goes to the one that is there now. */
export async function sendKeptWords(
  ports: PersonPorts,
  writer: Writer,
  run: OverseerRunRow,
  at: string,
): Promise<void> {
  const kept = await keptWords(ports.store, run)
  if (kept.length > 0) await sendKept(ports, writer, run, kept, at)
}

/** A run opens: what the person wrote before it becomes its first entry. */
export async function takeNote(
  store: SessionStore,
  run: OverseerRunRow,
  at: string,
): Promise<void> {
  const note = await noteOf(store, run.ownerUserId)
  if (note === '') return
  await store.overseer.append(run, { kind: 'asked', body: note, state: 'open' }, at)
  await saveNote(store, run.ownerUserId, '', at)
}

/** A run closes: words no overseer ever heard wait for the next one. */
export async function returnKeptWords(
  store: SessionStore,
  run: OverseerRunRow,
  at: string,
): Promise<void> {
  const kept = await keptWords(store, run)
  if (kept.length === 0) return
  const note = [await noteOf(store, run.ownerUserId), ...kept.map((entry) => entry.body)]
    .filter(Boolean)
    .join('\n\n')
  await saveNote(store, run.ownerUserId, note.slice(0, AWAY_NOTE_MAX_CHARS), at)
  for (const entry of kept)
    await store.overseer.settle(entry.id, { state: 'cleared', answer: null, at })
}

/** `offer:<session>:<createdAt>`, how an entry names the offer it stands for. */
const offerOfItem = (promptId: string): { sessionId: SessionId; createdAt: string } | undefined => {
  const [, sessionId, createdAt] = /^offer:([^:]+):(.+)$/.exec(promptId) ?? []
  return sessionId && createdAt ? { sessionId: asSessionId(sessionId), createdAt } : undefined
}

/** Whether what an entry stands for still waits for an answer. */
export async function promptWaits(store: SessionStore, promptId: string): Promise<boolean> {
  const offer = offerOfItem(promptId)
  return offer
    ? (await store.sessions.offerCreatedAt(offer.sessionId)) === offer.createdAt
    : (await store.interactions.get(promptId))?.status === 'asked'
}

const GONE = 'it does not wait for an answer any more'

/** Which of these a person's words name, by its label or its number: from 1, or 0 for none. */
function numberNamed(options: readonly string[], text: string): number {
  const wanted = text.trim().toLowerCase()
  return options.findIndex((one, at) => one.toLowerCase() === wanted || `${at + 1}` === wanted) + 1
}

/** Answer an open item. `prompt`: the prompt or offer it stands for has the answer. */
export async function answerItem(
  ports: PersonPorts,
  writer: Writer,
  user: UserId,
  id: string,
  given: string,
): Promise<{ to: 'prompt' | 'overseer' | 'session'; effectId?: string }> {
  const { store } = ports
  const [entry] = await store.overseer.entriesByIds([id])
  if (entry === undefined || entry.ownerUserId !== user)
    throw new SyncWriteRefused({ kind: 'target-not-found' })
  if (entry.state !== 'open' || (entry.kind !== 'blocked' && entry.kind !== 'held'))
    throw conflict(GONE)
  // Whoever hears of it has not seen the numbers. A prompt knows its own options.
  const { options = [] } = overseerEntryWireOf(entry)
  const text = entry.promptId === null ? (options[numberNamed(options, given) - 1] ?? given) : given
  const at = new Date().toISOString()
  const settled = await store.overseer.settle(id, { state: 'answered', answer: text, at })
  if (settled === undefined) throw conflict(GONE)
  if (entry.promptId !== null) {
    const effectId = await answerPrompt(ports, writer, user, entry.promptId, text)
    return { to: 'prompt', ...(effectId ? { effectId } : {}) }
  }
  const run = await store.overseer.openRun(user)
  const overseer = run && (await listener(store, run))
  const to = overseer ?? entry.sessionId
  const session = to ? await store.sessions.getSession(to) : undefined
  if (!session || session.ownerUserId !== user || session.deletedAt)
    throw conflict('no overseer works now, and the item names no session of yours to answer')
  const asked = (entry.needs ?? entry.body).split('\n')[0]!.slice(0, 200)
  await sendAsPerson(ports, writer, user, session.id, id, `About “${asked}”: ${text}`)
  return { to: overseer ? 'overseer' : 'session' }
}

/** As the person: a prompt through the answer every client uses, an offer by its action's message. */
async function answerPrompt(
  ports: PersonPorts,
  writer: Writer,
  user: UserId,
  promptId: string,
  text: string,
): Promise<string | undefined> {
  const { store, services } = ports
  if (!(await promptWaits(store, promptId))) throw conflict(GONE)
  const offered = offerOfItem(promptId)
  if (offered) {
    const offer = (await store.sessions.offersOf([offered.sessionId]))[offered.sessionId]
    const wanted = text.trim().toLowerCase()
    const action = offer?.actions.find(
      (one, at) => !one.input && (one.label.toLowerCase() === wanted || `${at + 1}` === wanted),
    )
    // The person's message takes the offer with it, as one typed in the chat does.
    await sendAsPerson(ports, writer, user, offered.sessionId, promptId, action?.prompt ?? text)
    return undefined
  }
  const ask = await store.interactions.get(promptId)
  if (!ask) throw conflict(GONE)
  if (!podiumCanAnswer(ask)) {
    const session = await store.sessions.getSession(ask.sessionId)
    const name = firstLine(session?.name || session?.title || '', 80)
    throw conflict(
      `it can be answered only in the session itself: ${name ? `“${name}” (${ask.sessionId})` : ask.sessionId}`,
    )
  }
  const spec = { kind: ask.kind, payload: ask.payload } as InteractionAskSpec
  // An option of the item, as `holdPrompt` wrote it, or the words every client may use.
  const lists = choicesOfSpec(spec)
  const option = lists.length === 1 ? numberNamed(lists[0] ?? [], text) : 0
  const read = option > 0 ? answerFrom(spec, { options: [option] }) : resolveAnswerText(spec, text)
  if (!read.ok) throw new SyncWriteRefused({ kind: 'invalid', message: read.message })
  const effectId = derivedEffectId(`overseer-item-answer\u0000${promptId}\u0000${text}`)
  await services.effects.createInUnit(writer, {
    id: effectId,
    kind: SESSION_ANSWER_KIND,
    target: { kind: 'session', id: ask.sessionId },
    input: { via: 'interaction', interactionId: ask.id, answer: read.answer },
    createdBy: user,
    actor: user,
  })
  return effectId
}
