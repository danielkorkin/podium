/**
 * AFTER A USED-UP PLAN (POD-20): THE OFFER, AND WHAT THE PERSON CHOSE.
 *
 * A session whose plan is used up cannot go on by itself, and Podium never moves it by itself to
 * another account or agent: it offers the ways on ({@link limitOffer}) and does the one a person
 * picked ({@link chooseAfterLimit}). A session never changes its harness: another harness is a NEW
 * session on the same issue, machine and folder, which starts from a summary.
 *
 * - ANOTHER CREDENTIAL: the credential switch as it is (`switch-credential.ts`), then one
 *   `continue`, which waits behind the restart in the session's own queue.
 * - ANOTHER HARNESS: the session is parked first, and the new one starts only once the park
 *   command has ended, so two agents never write in one folder. When the park or the start fails,
 *   the old session is still there with its conversation, and the offer is made again.
 * - WAITING: one `continue`, saved for the reset. A Claude Code session waits without being asked
 *   ({@link waitByDefault}), as Claude Code does on its own; for the others a person chooses it.
 *
 * What has to happen later is ONE job row per session (`sessions.after-limit`, key: the session),
 * so a new choice replaces the one before it and a restart of the server loses nothing. The run
 * (`after-limit-job.ts`) decides again from the row: a session that went on, was stopped, or was
 * switched meanwhile gets nothing. It acts at most once, and never asks for itself again after it
 * acted: a plan still used up is a new stop, with a new offer.
 *
 * EVERYTHING IS READ FROM ROWS, in any process. The offer costs the same reads whatever the number
 * of credentials: each is judged by `judgeCredential`, the launch's own rule, with no read.
 */

import { createHash } from 'node:crypto'
import {
  AUTO_CONTINUE_SENDER,
  type LimitAlternative,
  type LimitOffer,
  type RemainingQuota,
  type SessionContinueAfterLimitInput,
  type SessionContinueAfterLimitOutput,
} from '@podium/commands'
import { harnessContinuesAfterReset } from '@podium/harness/metadata'
import {
  type AgentInventory,
  AgentKind,
  type AgentQuotaWire,
  type AgentState,
  asSessionId,
  type CredentialId,
  CredentialIdField,
  type CredentialView,
  isUsageLimitText,
  type SessionDesired,
  type SessionId,
  SessionIdField,
  type UsageLimitStop,
  type UserId,
  usageLimitResetAt,
  usageLimitStop,
  WIRE_SHORT_LIST_MAX,
} from '@podium/model'
import { DEFAULT_HOME_ID } from '@podium/protocol'
import { SessionParkCommandBody } from '@podium/protocol/daemon'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { autoContinueMessageId } from '../../message-ids'
import { asSystemWrite } from '../../plain-command-scope'
import type { SessionRow, SessionStore } from '../../store'
import { judgeCredential, resolveSessionAccess } from '../credentials/access'
import { listCredentials } from '../credentials/list'
import { credentialRefusedError } from '../credentials/refusal-error'
import type { JobKindRef } from '../jobs/kinds'
import { scheduleJob } from '../jobs/schedule'
import { type PresentRow, presentRowOf } from '../live-readings/session-now'
import { onCommandEnded } from '../machine-commands'
import type { MessageDeliveryService } from '../messages/service'
import type { MessageWriter } from '../messages/writer'
import type { LifecycleOutcome } from './lifecycle-wish'
import { SESSION_PARK_KIND } from './park-command'
import { driverRequestOf } from './switch-credential'

// ---------------------------------------------------------------------------
// The saved choice
// ---------------------------------------------------------------------------

/** What is still to be done for a session, and the stop it is for. */
export const AfterLimitChoice = z.discriminatedUnion('do', [
  /** Send one `continue` at the reset. */
  z.object({
    do: z.literal('continue'),
    stop: z.string(),
    credentialId: CredentialIdField.nullable(),
    /** The session's lifecycle revision when it was saved: a later wish ends the wait. */
    revision: z.number().int(),
  }),
  /** Once the session is parked: switch its credential and wake it (a harness's own menu). */
  z.object({
    do: z.literal('switch'),
    stop: z.string(),
    credentialId: CredentialIdField.nullable(),
    by: z.string(),
  }),
  /** Once the session is parked: start the session that goes on. */
  z.object({
    do: z.literal('launch'),
    stop: z.string(),
    sessionId: SessionIdField,
    agentKind: AgentKind,
    credentialId: CredentialIdField.nullable(),
  }),
  /** Nothing to do: kept so that {@link waitByDefault} does not save a wait for this stop. */
  z.object({
    do: z.literal('settled'),
    stop: z.string(),
    /** The person cancelled the wait (absent), or the `continue` was sent when the conversation's
     *  head stood at this rev (`store/chat-items.ts`): what the session did since is above it. */
    sentAtRev: z.number().int().nonnegative().optional(),
    /** The session stopped again and no work was seen yet: look once more at this time (ms). */
    lookAgain: z.number().int().optional(),
  }),
])
export type AfterLimitChoice = z.infer<typeof AfterLimitChoice>

export const AFTER_LIMIT_JOB: JobKindRef<AfterLimitChoice> = Object.freeze({
  kind: 'sessions.after-limit',
  lane: 'worker',
  payload: AfterLimitChoice,
})

/** The provider's reset times are whole minutes: a `continue` on the dot can still be early. */
export const RESET_MARGIN_MS = 60_000

/** How long a choice waits for its session's park before the row is looked at again. The park's
 *  own end asks for the run; this only heals one that was lost. */
export const PARK_RECHECK_MS = 10 * 60_000

/** How long a settled stop is remembered. A `continue` with nothing done after it stops again
 *  within moments of reaching the agent. */
const SETTLED_KEPT_MS = 7 * 24 * 3_600_000

/** The stop and the conversation before it are separate reports: a stop can be saved first. */
const LOOK_AGAIN_MS = 10_000
/** What the look itself may take, before an open card reads the offer again. */
const LOOK_TAKES_MS = 3_000

/** Whether the work is being moved elsewhere, once the session is parked. */
const isMove = (
  choice: AfterLimitChoice,
): choice is Extract<AfterLimitChoice, { do: 'switch' | 'launch' }> =>
  choice.do === 'switch' || choice.do === 'launch'

/** Save `choice` for `sessionId` in place of any other, due at `at`. */
async function saveChoice(
  store: SessionStore,
  sessionId: SessionId,
  choice: AfterLimitChoice,
  at: number,
): Promise<void> {
  await store.transact(async () => {
    // Scheduling over a row keeps its earlier due time; this choice has its own.
    await store.database.jobs.cancel(store.workspaceId, AFTER_LIMIT_JOB.kind, sessionId)
    await scheduleJob(store.database, AFTER_LIMIT_JOB, {
      workspaceId: store.workspaceId,
      key: sessionId,
      payload: choice,
      due: { at },
    })
  })
}

/** Forget what was saved for the session. */
async function dropChoice(store: SessionStore, sessionId: SessionId): Promise<void> {
  await store.database.jobs.cancel(store.workspaceId, AFTER_LIMIT_JOB.kind, sessionId)
}

/** That the `continue` of `stop` is sent, and where the conversation stands. */
const sentChoice = async (
  store: SessionStore,
  sessionId: SessionId,
  stop: string,
): Promise<AfterLimitChoice> => ({
  do: 'settled',
  stop,
  sentAtRev: await store.chatItems.head(sessionId),
})

/** What a run leaves in its place. */
interface NextChoice {
  readonly choice: AfterLimitChoice
  readonly at: number
}

/** Leave `next` for later, in the transaction that finishes the run: the held row stays for it. */
export async function leaveNext(
  store: SessionStore,
  sessionId: SessionId,
  next: NextChoice,
): Promise<void> {
  await scheduleJob(store.database, AFTER_LIMIT_JOB, {
    workspaceId: store.workspaceId,
    key: sessionId,
    payload: next.choice,
    due: { at: next.at },
  })
}

/** The run's own note that it sent the `continue`, in the transaction that finishes it. */
export async function noteSent(
  store: SessionStore,
  sessionId: SessionId,
  stop: string,
  now: number,
): Promise<void> {
  await leaveNext(store, sessionId, {
    choice: await sentChoice(store, sessionId, stop),
    at: now + SETTLED_KEPT_MS,
  })
}

interface SavedChoice {
  readonly choice: AfterLimitChoice
  readonly dueAt: number | null
}

/** What is saved for the session, whichever stop it is for. */
async function savedRow(
  store: SessionStore,
  sessionId: SessionId,
): Promise<SavedChoice | undefined> {
  const row = await store.database.jobs.get(store.workspaceId, AFTER_LIMIT_JOB.kind, sessionId)
  if (!row?.payloadJson || row.parkedAt !== null) return undefined
  const parsed = AfterLimitChoice.safeParse(JSON.parse(row.payloadJson))
  return parsed.success ? { choice: parsed.data, dueAt: row.dueAt } : undefined
}

/** What is saved for the session's stop, and when it is due. A saved choice for an earlier stop
 *  is none: its run would do nothing. */
export async function savedChoice(
  store: SessionStore,
  sessionId: SessionId,
  stop: string,
): Promise<SavedChoice | undefined> {
  const saved = await savedRow(store, sessionId)
  return saved?.choice.stop === stop ? saved : undefined
}

/** A reset further away is waited for only when a person chooses it, as in Claude Code. */
const DEFAULT_WAIT_MAX_MS = 24 * 3_600_000

/**
 * THE DEFAULT: whether a stopped session waits for its plan's reset without being asked. Claude
 * Code only, on a plan and not on an API key, for a reset within a day, and not where the machine
 * owner turned Claude Code's own continue off. `resetsAt` is known.
 */
async function continuesByItself(
  store: SessionStore,
  row: SessionRow,
  resetsAt: number,
  now: number,
): Promise<boolean> {
  if (!harnessContinuesAfterReset(row.agentKind) || resetsAt - now > DEFAULT_WAIT_MAX_MS)
    return false
  if (row.credentialId) {
    const credential = await store.credentials.get(row.credentialId as CredentialId)
    if (credential?.type === 'anthropic.api-key') return false
  }
  const [machine, custodian] = await Promise.all([
    store.machines.getMachine(row.machineId),
    store.machines.custodian(row.machineId),
  ])
  const agent = machine?.inventory?.agents.find((candidate) => candidate.kind === row.agentKind)
  return custodian !== row.ownerUserId || agent?.continuesAfterReset !== false
}

/** How many items after a `continue` are looked at: its own prompt and notices come first. */
const WORK_LOOKAHEAD = 50

/** Whether the agent did anything since `rev`: a tool call that ended, or a message of its own
 *  that is not the provider's limit notice. */
async function workedSince(
  store: SessionStore,
  sessionId: SessionId,
  rev: number,
): Promise<boolean> {
  // Runs in the report's transaction too, so never a pack file. Items are packed after a quiet
  // week: work that is packed already was real.
  const { items, packedAbove } = await store.chatItems.follow(sessionId, rev, WORK_LOOKAHEAD)
  if (packedAbove) return true
  return items.some(({ item }) =>
    item.role === 'assistant'
      ? item.text.trim() !== '' && !isUsageLimitText(item.text)
      : item.role === 'tool' && item.toolResult !== undefined,
  )
}

/**
 * A session's state was recorded: when it names a stop on a used-up plan, save the wait where that
 * is the default. Runs in the transaction that records the state, so the stop and its wait are
 * saved together, and decides from rows, so a restart changes nothing:
 *
 * - The stop's text may arrive after the stop, and bring the reset with it. It never replaces what
 *   the person chose for that stop: a move, or no wait.
 * - A stop after a `continue` gets a wait only if the session did some work in between. A plan that
 *   is still used up is not tried again and again; a long task goes on from reset to reset. Work
 *   that is not saved yet is looked for once more by the job ({@link lookAgain}).
 */
export async function waitByDefault(
  store: SessionStore,
  sessionId: SessionId,
  prev: AgentState | undefined,
  next: AgentState,
  now: number,
): Promise<void> {
  const stop = usageLimitStop(next)
  if (!stop || stop.menu) return
  const before = usageLimitStop(prev)
  if (before?.since === stop.since && before.text === stop.text) return
  const row = await store.sessions.getSession(sessionId)
  if (!row || !harnessContinuesAfterReset(row.agentKind)) return
  const saved = (await savedRow(store, sessionId))?.choice
  if (saved?.stop === stop.since && saved.do !== 'continue') return
  const resetsAt = await defaultWaitFor(store, row, stop, now)
  if (resetsAt === undefined) return
  if (
    saved?.do === 'settled' &&
    saved.sentAtRev !== undefined &&
    !(await workedSince(store, sessionId, saved.sentAtRev))
  ) {
    const at = now + LOOK_AGAIN_MS
    await saveChoice(store, sessionId, { ...saved, lookAgain: at }, at)
    return
  }
  await saveWait(store, row, stop, resetsAt)
}

/** The reset this stop waits for without being asked; undefined where that is not the default. */
async function defaultWaitFor(
  store: SessionStore,
  row: SessionRow,
  stop: UsageLimitStop,
  now: number,
): Promise<number | undefined> {
  const offer = await limitOffer(store, row.id, now)
  if (offer?.stop !== stop.since || !offer.canWait || !offer.resetsAt || offer.continuedIn) return
  const resetsAt = Date.parse(offer.resetsAt)
  return (await continuesByItself(store, row, resetsAt, now)) ? resetsAt : undefined
}

/**
 * The job's second look at a stop after a `continue`: the wait to save if the session did work
 * after all, else the note itself, kept without another look. It reads before the run's last
 * transaction; a choice the person makes meanwhile takes the row from the run, which then saves
 * nothing.
 */
export async function lookAgain(
  store: SessionStore,
  sessionId: SessionId,
  note: Extract<AfterLimitChoice, { do: 'settled' }>,
  now: number,
): Promise<NextChoice> {
  const row = await presentRowOf(store, sessionId)
  const stop = stopOf(row)
  const worked =
    note.sentAtRev !== undefined && (await workedSince(store, sessionId, note.sentAtRev))
  const resetsAt =
    row && stop && !stop.menu && stop.since !== note.stop && worked
      ? await defaultWaitFor(store, row, stop, now)
      : undefined
  const { lookAgain: _done, ...kept } = note
  return row && stop && resetsAt !== undefined
    ? { choice: waitChoice(row, stop), at: resetsAt + RESET_MARGIN_MS }
    : { choice: kept, at: now + SETTLED_KEPT_MS }
}

const waitChoice = (row: SessionRow, stop: UsageLimitStop): AfterLimitChoice => ({
  do: 'continue',
  stop: stop.since,
  credentialId: (row.credentialId ?? null) as CredentialId | null,
  revision: row.lifecycle?.revision ?? 0,
})

/** Save the one `continue` for the reset; answers when it is sent. */
async function saveWait(
  store: SessionStore,
  row: SessionRow,
  stop: UsageLimitStop,
  resetsAt: number,
): Promise<number> {
  const at = resetsAt + RESET_MARGIN_MS
  await saveChoice(store, row.id, waitChoice(row, stop), at)
  return at
}

// The session's park ended, in the transaction that ended it: what waits for it is due now.
onCommandEnded(SESSION_PARK_KIND, async (command, { store }) => {
  const body = SessionParkCommandBody.safeParse(command.body)
  if (!body.success || body.data.stop) return
  const key = body.data.sessionId
  const row = await store.database.jobs.get(store.workspaceId, AFTER_LIMIT_JOB.kind, key)
  if (!row?.payloadJson) return
  const parsed = AfterLimitChoice.safeParse(JSON.parse(row.payloadJson))
  if (!parsed.success || !isMove(parsed.data)) return
  await scheduleJob(store.database, AFTER_LIMIT_JOB, {
    workspaceId: store.workspaceId,
    key,
    payload: parsed.data,
  })
})

// ---------------------------------------------------------------------------
// The session that goes on
// ---------------------------------------------------------------------------

/** How often one stop may be handed to a new session: a start that failed can be tried again. */
const MAX_STARTS = 8

/**
 * The id of the `attempt`th session started for one stop: the same each time it is asked, so two
 * clicks name one session. A version 4 UUID in form, as every new session's id is.
 */
export function continuationId(sessionId: SessionId, stop: string, attempt: number): SessionId {
  const hex = createHash('sha256')
    .update(`after-limit\u0000${sessionId}\u0000${stop}\u0000${attempt}`)
    .digest('hex')
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16)
  return asSessionId(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`,
  )
}

/**
 * The session this stop's work went on in, if one started or is starting, and the id the next
 * start takes. A start that failed counts as none. Most show only as a session that exited without
 * ever having a conversation: the program was missing, or refused its key and left.
 */
async function continuationOf(
  store: SessionStore,
  sessionId: SessionId,
  stop: string,
): Promise<{ readonly in?: SessionId; readonly next?: SessionId }> {
  const ids = Array.from({ length: MAX_STARTS }, (_, n) => continuationId(sessionId, stop, n))
  const targets = await store.effects.liveOnTargets(ids.map((id) => ({ kind: 'session', id })))
  const [rows, records] = await Promise.all([
    store.sessions.getSessions(ids),
    store.effects.getMany(targets.map((target) => target.id)),
  ])
  const recordOf = new Map(records.map((record) => [record.target.id, record] as const))
  for (const id of ids) {
    const row = rows.get(id)
    const record = recordOf.get(id)
    if (row) {
      const neverWorked = row.resumeValue === null && !row.hasTranscript
      if (row.deletedAt || (row.status === 'exited' && (row.spawnFailure || neverWorked))) continue
      return { in: id }
    }
    if (!record) return { next: id }
    if (record.status === 'failed' || record.status === 'cancelled') continue
    return { in: id }
  }
  return {}
}

// ---------------------------------------------------------------------------
// The offer
// ---------------------------------------------------------------------------

type Windows = AgentQuotaWire['windows']

/** The windows that gate all work and have not reset since they were read. */
export function gatingWindows(quota: AgentQuotaWire | undefined, now: number): Windows {
  if (quota?.status !== 'ok') return []
  return quota.windows.filter(
    (window) =>
      window.scopeModel === undefined &&
      window.pool === undefined &&
      (window.resetsAt === '' || Date.parse(window.resetsAt) > now),
  )
}

export const usedUp = (windows: Windows): Windows =>
  windows.filter((window) => window.usedPercent >= 100)

const instant = (at: number): string => new Date(at).toISOString()

/** What is left in the tightest window. */
function remainingQuota(
  quota: AgentQuotaWire | undefined,
  windows: Windows,
): RemainingQuota | undefined {
  const tightest = windows.reduce<Windows[number] | undefined>(
    (worst, window) => (worst && worst.usedPercent >= window.usedPercent ? worst : window),
    undefined,
  )
  const readAt = Date.parse(quota?.fetchedAt ?? '')
  if (!tightest || !Number.isFinite(readAt)) return undefined
  const resetsAt = Date.parse(tightest.resetsAt)
  return {
    remainingPercent: Math.round(Math.min(100, Math.max(0, 100 - tightest.usedPercent))),
    window: tightest.label.slice(0, 200),
    ...(Number.isFinite(resetsAt) ? { resetsAt: instant(resetsAt) } : {}),
    readAt: instant(readAt),
  }
}

/** Most left first; what is not known comes after what is. */
const byQuota = (a: LimitAlternative, b: LimitAlternative): number =>
  (b.quota?.remainingPercent ?? -1) - (a.quota?.remainingPercent ?? -1)

const canResume = (row: SessionRow): boolean => row.resumeValue !== null
const isRunning = (row: SessionRow): boolean => row.status === 'live' || row.status === 'starting'

/** The used-up plan a session is stopped on, from its row. */
export function stopOf(row: PresentRow | undefined): UsageLimitStop | undefined {
  if (!row || row.deletedAt || row.archived || row.agentKind === 'shell') return undefined
  return usageLimitStop(row.agentState)
}

/**
 * THE OFFER for a session stopped on a used-up plan; `null` when it is not. The caller has checked
 * that the reader owns the session, and every credential is one its owner may use.
 */
export async function limitOffer(
  store: SessionStore,
  sessionId: SessionId,
  now: number,
): Promise<LimitOffer | null> {
  const row = await presentRowOf(store, sessionId)
  const stop = stopOf(row)
  if (!row?.ownerUserId || !stop) return null
  const owner = row.ownerUserId
  const [machine, custodian, views, lastSaved, continuation] = await Promise.all([
    store.machines.getMachine(row.machineId),
    store.machines.custodian(row.machineId),
    listCredentials(store, owner),
    savedRow(store, sessionId),
    continuationOf(store, sessionId, stop.since),
  ])
  const saved = lastSaved?.choice.stop === stop.since ? lastSaved : undefined
  // A machine's quota is its custodian's: nobody else is told what is left on it.
  const custody = custodian === owner
  const [reading] = custody ? await store.quotaHistory.readings([row.machineId]) : []
  const quotaOf = (harness: string, homeId: string) =>
    reading?.agents.find(
      (quota) => quota.agent === harness && (quota.homeId ?? DEFAULT_HOME_ID) === homeId,
    )

  const agents = machine?.inventory?.agents ?? []
  const current = (row.credentialId ?? null) as CredentialId | null
  const currentAgent = agents.find((agent) => agent.kind === row.agentKind)
  const currentView = views.find((view) => view.id === current)
  const currentAccount =
    current === null ? currentAgent?.login.identity?.fingerprint : currentView?.identity.fingerprint

  /** What this person can run `agent` on, on this machine, that is not known to be used up. */
  const waysOn = (agent: AgentInventory, driverId?: string): LimitAlternative[] => {
    const sameHarness = agent.kind === row.agentKind
    const sameAccount = (fingerprint: string | undefined) =>
      sameHarness && fingerprint !== undefined && fingerprint === currentAccount
    const out: LimitAlternative[] = []
    let ownLoginListed = false
    const add = (
      homeId: string | undefined,
      way: Pick<LimitAlternative, 'credentialId' | 'label'>,
    ) => {
      const quota = homeId === undefined ? undefined : quotaOf(agent.kind, homeId)
      const windows = gatingWindows(quota, now)
      if (usedUp(windows).length > 0) return
      const remaining = remainingQuota(quota, windows)
      out.push({ agentKind: agent.kind, ...way, ...(remaining ? { quota: remaining } : {}) })
    }
    for (const view of views) {
      if (view.status === 'revoked') continue
      const access = judgeCredential(view, agent.kind, driverId, {
        agent,
        custodian,
        allowed: view.allowedMachines.includes(row.machineId),
      })
      if (!access.ok) continue
      const homeId = access.delivery.kind === 'home' ? access.delivery.homeId : undefined
      if (homeId === DEFAULT_HOME_ID) ownLoginListed = true
      if (sameHarness && view.id === current) continue
      if (sameAccount(view.identity.fingerprint) || limited(view, now)) continue
      add(homeId, { credentialId: view.id, label: view.label })
    }
    // The harness's own login, where no credential already stands for it.
    if (
      custody &&
      !ownLoginListed &&
      agent.login.state === 'in' &&
      !(sameHarness && current === null) &&
      !sameAccount(agent.login.identity?.fingerprint)
    ) {
      add(DEFAULT_HOME_ID, { credentialId: null })
    }
    return out.sort(byQuota).slice(0, WIRE_SHORT_LIST_MAX)
  }

  const installed = agents.filter((agent) => agent.installed === true)
  const sameHarness = installed.find((agent) => agent.kind === row.agentKind)
  const resetsAt = resetOf(stop, now, () => {
    const access =
      currentView &&
      judgeCredential(currentView, row.agentKind as AgentKind, driverRequestOf(row), {
        agent: currentAgent,
        custodian,
        allowed: true,
      })
    const homeId =
      current === null
        ? DEFAULT_HOME_ID
        : access?.ok && access.delivery.kind === 'home'
          ? access.delivery.homeId
          : undefined
    return homeId === undefined ? undefined : quotaOf(row.agentKind, homeId)
  })
  const moving = saved !== undefined && isMove(saved.choice)
  const lookAt = lastSaved?.choice.do === 'settled' ? lastSaved.choice.lookAgain : undefined
  return {
    stop: stop.since,
    ...(stop.text ? { text: stop.text.slice(0, 4096) } : {}),
    ...(resetsAt !== undefined ? { resetsAt: instant(resetsAt) } : {}),
    credentials:
      sameHarness && (canResume(row) || (isRunning(row) && !stop.menu))
        ? waysOn(sameHarness, driverRequestOf(row))
        : [],
    // Parking keeps the conversation only where there is one to resume.
    // Another agent is another session, which an overseer's role does not go to (POD-154).
    agents:
      row.role || (isRunning(row) && !canResume(row))
        ? []
        : installed
            .filter((agent) => agent.kind !== row.agentKind)
            .flatMap((agent) => waysOn(agent))
            .sort(byQuota)
            .slice(0, WIRE_SHORT_LIST_MAX),
    canWait:
      resetsAt !== undefined && resetsAt > now && !stop.menu && (isRunning(row) || canResume(row)),
    ...(saved?.choice.do === 'continue' && saved.dueAt !== null
      ? { waitingUntil: instant(saved.dueAt) }
      : {}),
    // A look that is late is asked for less and less often.
    ...(lookAt !== undefined ? { readAgainInMs: Math.abs(lookAt - now) + LOOK_TAKES_MS } : {}),
    ...(continuation.in ? { continuedIn: continuation.in } : {}),
    ...(moving ? { moving: true as const } : {}),
    ...(saved?.choice.do === 'launch' ? { movingTo: saved.choice.sessionId } : {}),
  }
}

/** Another session met this credential's limit and it has not reset. */
const limited = (view: CredentialView, now: number): boolean =>
  view.limitReachedUntil !== undefined && Date.parse(view.limitReachedUntil) > now

/**
 * When the plan resets: the provider's own sentence first, since it is about the limit that was
 * met, then the machine's reading, where every used-up window must have reset.
 */
function resetOf(
  stop: UsageLimitStop,
  now: number,
  quota: () => AgentQuotaWire | undefined,
): number | undefined {
  const said = usageLimitResetAt(stop.text, Date.parse(stop.since))
  if (said !== undefined) return said
  const resets = usedUp(gatingWindows(quota(), now)).map((window) => Date.parse(window.resetsAt))
  return resets.length > 0 && resets.every(Number.isFinite) ? Math.max(...resets) : undefined
}

// ---------------------------------------------------------------------------
// The choice
// ---------------------------------------------------------------------------

/** What a choice acts through. */
export interface AfterLimitPorts {
  readonly store: SessionStore
  readonly now: () => number
  /** A lifecycle wish as the caller (`LifecycleEditsPort.desire`). */
  desire(sessionId: SessionId, desired: SessionDesired): Promise<LifecycleOutcome>
  switchCredential(
    input: { sessionId: SessionId; credentialId: CredentialId | null; whenBusy: 'interrupt' },
    by: UserId,
  ): Promise<unknown>
  /** One `continue` for the session, once for each id. */
  sendContinue(input: { sessionId: SessionId; messageId: string; wake: boolean }): Promise<void>
}

const refused = (message: string): TRPCError =>
  new TRPCError({ code: 'PRECONDITION_FAILED', message })

/** The one `continue` of a stop, on the credential it goes on with. */
export const continueId = (
  sessionId: SessionId,
  stop: string,
  credentialId: CredentialId | null,
): string => autoContinueMessageId(sessionId, `limit:${stop}:${credentialId ?? 'own-login'}`)

/** Do what the person chose. The caller has checked that they own the session. */
export async function chooseAfterLimit(
  ports: AfterLimitPorts,
  input: SessionContinueAfterLimitInput,
  by: UserId,
): Promise<SessionContinueAfterLimitOutput> {
  const { store } = ports
  const { sessionId, choice } = input
  if (choice.kind === 'cancel-wait') {
    // Only a wait is taken back: a move already parks the session.
    if ((await savedChoice(store, sessionId, input.stop))?.choice.do === 'continue') {
      const at = ports.now() + SETTLED_KEPT_MS
      await saveChoice(store, sessionId, { do: 'settled', stop: input.stop }, at)
    }
    return {}
  }
  const row = await presentRowOf(store, sessionId)
  const stop = stopOf(row)
  if (!row?.ownerUserId || stop?.since !== input.stop) {
    throw refused('This session is no longer stopped on that limit.')
  }
  const continuation = await continuationOf(store, sessionId, stop.since)
  if (continuation.in) {
    // A second click on the same choice answers with the session the first one started.
    if (choice.kind === 'agent') return { sessionId: continuation.in }
    throw refused('This work already went on in another session.')
  }
  switch (choice.kind) {
    case 'wait': {
      const offer = await limitOffer(store, sessionId, ports.now())
      if (!offer?.canWait || !offer.resetsAt) {
        throw refused('The time this plan resets is not known, so nothing can be saved for it.')
      }
      return {
        waitingUntil: instant(await saveWait(store, row, stop, Date.parse(offer.resetsAt))),
      }
    }
    case 'credential': {
      if (!isRunning(row) && !canResume(row)) {
        throw refused('This session has no conversation to go on with.')
      }
      if (stop.menu && isRunning(row)) {
        // The harness shows its own menu: it leaves with the process, and the conversation wakes
        // on the other credential.
        await assertMayRun(store, row, row.agentKind as AgentKind, choice.credentialId)
        await parkThen(ports, row, {
          do: 'switch',
          stop: stop.since,
          credentialId: choice.credentialId,
          by,
        })
        return {}
      }
      await ports.switchCredential(
        { sessionId, credentialId: choice.credentialId, whenBusy: 'interrupt' },
        by,
      )
      const sent = await sentChoice(store, sessionId, stop.since)
      await saveChoice(store, sessionId, sent, ports.now() + SETTLED_KEPT_MS)
      await ports.sendContinue({
        sessionId,
        messageId: continueId(sessionId, stop.since, choice.credentialId),
        // A running session is restarting: its `continue` waits for that. It must not wake the
        // session if the restart fails, since the work then goes on in a new one.
        wake: !isRunning(row),
      })
      return {}
    }
    case 'agent': {
      if (row.role) throw refused('The Overseer keeps its agent until this time away is over.')
      if (choice.agentKind === row.agentKind) {
        throw refused('That is the agent this session already runs.')
      }
      await assertMayRun(store, row, choice.agentKind, choice.credentialId)
      if (!continuation.next)
        throw refused('This was tried too often. Start a new session instead.')
      await parkThen(ports, row, {
        do: 'launch',
        stop: stop.since,
        sessionId: continuation.next,
        agentKind: choice.agentKind,
        credentialId: choice.credentialId,
      })
      return { sessionId: continuation.next }
    }
  }
}

/** The harness is there, and the session's owner may run it on that credential. */
async function assertMayRun(
  store: SessionStore,
  row: SessionRow,
  harness: AgentKind,
  credentialId: CredentialId | null,
): Promise<void> {
  const agent = (await store.machines.getMachine(row.machineId))?.inventory?.agents.find(
    (candidate) => candidate.kind === harness,
  )
  if (agent?.installed !== true) throw refused('That agent is not installed on this machine.')
  const driverId = harness === row.agentKind ? driverRequestOf(row) : undefined
  const access = await resolveSessionAccess(store, {
    harness,
    ...(driverId ? { driverId } : {}),
    credentialId,
    actingUserId: row.ownerUserId as UserId,
    machineId: row.machineId,
    sessionId: row.id,
  })
  if (!access.ok) throw credentialRefusedError(access.refusal, access.message)
  if (credentialId === null && agent.login.state !== 'in') {
    throw refused('That agent is not signed in on this machine.')
  }
}

/**
 * Save `choice`, then park the session. Saved FIRST, so the park's end always finds it; a park
 * that is refused puts back what it replaced, and nothing has changed.
 */
async function parkThen(
  ports: AfterLimitPorts,
  row: SessionRow,
  choice: AfterLimitChoice,
): Promise<void> {
  const { store, now } = ports
  const before = await savedRow(store, row.id)
  const takeBack = async () => {
    if (before && !isMove(before.choice) && before.dueAt !== null) {
      await saveChoice(store, row.id, before.choice, before.dueAt)
    } else await dropChoice(store, row.id)
  }
  await saveChoice(store, row.id, choice, now() + PARK_RECHECK_MS)
  if (isRunning(row)) {
    let parked: LifecycleOutcome
    try {
      parked = await ports.desire(row.id, 'hibernated')
    } catch (error) {
      await takeBack()
      throw error
    }
    if (!parked.ok) {
      await takeBack()
      throw refused(`This session could not be stopped: ${parked.reason ?? 'no reason was given'}.`)
    }
  }
  // Its process may be gone already; a run that finds it still there waits for the park's end.
  await scheduleJob(store.database, AFTER_LIMIT_JOB, {
    workspaceId: store.workspaceId,
    key: row.id,
    payload: choice,
  })
}

/** The offer and the choice of one workspace, on rows (`ApiServices.afterLimit`). */
export class AfterLimitService {
  constructor(
    private readonly deps: {
      readonly store: SessionStore
      readonly now: () => number
      readonly messages: Pick<MessageDeliveryService, 'send' | 'sendInTransaction'>
      /** What the job writes a message and a launch record with. */
      readonly writer: MessageWriter
      readonly switchCredential: AfterLimitPorts['switchCredential']
    },
  ) {}

  get writer(): MessageWriter {
    return this.deps.writer
  }

  async offer(sessionId: SessionId): Promise<LimitOffer | null> {
    return await limitOffer(this.deps.store, sessionId, this.deps.now())
  }

  async choose(
    input: SessionContinueAfterLimitInput,
    by: UserId,
    desire: AfterLimitPorts['desire'],
  ): Promise<SessionContinueAfterLimitOutput> {
    const { store, now, switchCredential } = this.deps
    return await chooseAfterLimit(
      {
        store,
        now,
        desire,
        switchCredential,
        sendContinue: async (send) => {
          // The server's own fixed `continue`, in no part the caller's words: a system write.
          await asSystemWrite(
            async () =>
              await this.deps.messages.send(
                this.deps.writer,
                CONTINUE_SENDER,
                continueMessage(send),
              ),
          )
        },
      },
      input,
      by,
    )
  }

  /** The job's `continue`, in the transaction that finishes the job. */
  async sendContinueInTransaction(send: ContinueSend): Promise<void> {
    await this.deps.messages.sendInTransaction(
      this.deps.writer,
      CONTINUE_SENDER,
      continueMessage(send),
    )
  }
}

type ContinueSend = Parameters<AfterLimitPorts['sendContinue']>[0]

const CONTINUE_SENDER = { kind: 'system', name: AUTO_CONTINUE_SENDER } as const

const continueMessage = ({ sessionId, messageId, wake }: ContinueSend) => ({
  messageId,
  to: { kind: 'session' as const, id: sessionId },
  kind: 'message' as const,
  urgency: 'next-turn' as const,
  lifecycle: wake ? ('wake' as const) : ('wait' as const),
  body: 'continue',
})
