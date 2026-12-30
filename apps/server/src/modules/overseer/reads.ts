/**
 * WHAT AWAY MODE AND ITS OVERSEER KNOW NOW (POD-164; docs/design/POD-149-overseer.md §5): the reads
 * behind `podium away` and `podium overseer status | agents | prompts | log`.
 *
 * WHOSE. Each takes the person: the calling overseer's, taken from its capability, or the person
 * signed in. Everything returned is that person's own, so nobody reads another member's run.
 *
 * NOTHING IS DECIDED HERE. Who decides a prompt is `decisionOn`, and why a session counts as stopped
 * is the look's own rule, so these show what the look will do.
 */
import {
  type AwayChoice,
  type AwayPolicy,
  type AwayPromptKind,
  agentActivityAt,
  isAgentComputing,
  isIssueClosed,
  type OverseerEntryWire,
  type SessionId,
  type UserId,
  usageLimitStop,
} from '@podium/model'
import { formatIssueRef } from '@podium/protocol'
import { z } from 'zod'
import type { ApiServices } from '../../api-services'
import type { SessionStore } from '../../store'
import type { OverseerRunRow } from '../../store/overseer'
import type { SessionRow } from '../../store/types'
import { AWAY_UNTIL_PREFERENCE, isAwayNow } from '../away/actor'
import { HOLD_AFTER_MS, isOpenWork, OVERSEER_STARTS, stoppedWithWorkLeft } from '../away/away-mode'
import {
  ANSWER_ATTEMPTS,
  answerEffectId,
  awayPolicyOf,
  decisionOn,
  firstLine,
  isOwnSession,
  openPrompts,
  promptLines,
} from '../away/prompts'
import { overseerEntryWireOf } from '../away/records'
import { type AwayWatch, awayWatchOf, troubleOf } from '../away/watch-state'
import { type LogNames, namesIn } from './names'

export interface OverseerReadPorts {
  readonly store: SessionStore
  readonly services: Pick<ApiServices, 'machines'>
}

const iso = (ms: number): string => new Date(ms).toISOString()

/** The person's sessions that run. */
const runningOf = async (store: SessionStore, person: UserId): Promise<SessionRow[]> =>
  (await store.sessions.sessionsWithStatuses(['starting', 'live'])).filter((row) =>
    isOwnSession(row, person),
  )

// ---------------------------------------------------------------------------
// Away
// ---------------------------------------------------------------------------

/** `none`: the person is present. `stuck`: it hangs, and Podium replaces it if it does not go on.
 *  `gone`: there will be no other. `from before the update`: one without a run or a log, which works
 *  until this time away ends. */
export type OverseerPresence =
  | 'none'
  | 'starting'
  | 'working'
  | 'stuck'
  | 'waiting for its plan'
  | 'handing over'
  | 'gone'
  | 'from before the update'

export interface AwayStatus {
  readonly person: UserId
  readonly away: boolean
  /** When the open run began. */
  readonly since?: string
  /** When away mode ends by itself. */
  readonly until?: string
  /** Who decides what now, the choices for this time away included. */
  readonly policy: AwayPolicy
  /** The kinds that differ from the lasting choices this time. */
  readonly thisTimePolicy: Readonly<Partial<Record<AwayPromptKind, AwayChoice>>>
  readonly overseer: OverseerPresence
  /** How much waits for the person in the open run. */
  readonly waiting: number
}

async function presenceOf(
  store: SessionStore,
  person: UserId,
  away: boolean,
  run: OverseerRunRow | undefined,
): Promise<OverseerPresence> {
  if (run === undefined) {
    if (!away) return 'none'
    const former = (await awayWatchOf(store, person))?.overseer
    const session = former && (await store.sessions.getSession(former.sessionId))
    return session && session.status !== 'exited' && !session.deletedAt
      ? 'from before the update'
      : 'starting'
  }
  if (run.handoverAskedAt !== null || !away) return 'handing over'
  const trouble = await troubleOf(store, run.ownerUserId, run.id)
  if (trouble) return trouble.kind === 'plan' ? 'waiting for its plan' : trouble.kind
  const session = run.sessionId ? await store.sessions.getSession(run.sessionId) : undefined
  if (session === undefined) return 'starting'
  if (session.status !== 'exited') return 'working'
  return run.starts >= OVERSEER_STARTS ? 'gone' : 'starting'
}

/** The items a person has to answer; their own unheard words are no item. */
const itemsOf = async (store: SessionStore, run: OverseerRunRow): Promise<OverseerEntryWire[]> =>
  (await store.overseer.openItems(run))
    .filter((entry) => entry.kind !== 'asked')
    .map(overseerEntryWireOf)

async function awayAnd(store: SessionStore, person: UserId) {
  const away = await isAwayNow(store, person)
  const run = await store.overseer.openRun(person)
  const items = run ? await itemsOf(store, run) : []
  const chosen = await store.settings.userPreferences.getFor(person)
  const until = chosen.get(AWAY_UNTIL_PREFERENCE)
  const thisTime = chosen.get('away.thisTime.policy')
  const status: AwayStatus = {
    person,
    away,
    ...(run ? { since: run.startedAt } : {}),
    ...(away && typeof until === 'string' && until ? { until } : {}),
    policy: await awayPolicyOf(store, person),
    thisTimePolicy: typeof thisTime === 'object' && thisTime !== null ? thisTime : {},
    overseer: await presenceOf(store, person, away, run),
    waiting: items.length,
  }
  return { status, run, items, chosen }
}

export const awayStatus = async (store: SessionStore, person: UserId): Promise<AwayStatus> =>
  (await awayAnd(store, person)).status

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

/** `stuck`: it does nothing though something is left, and somebody has to look. */
export const AGENT_STATES = ['stuck', 'idle', 'working'] as const
export type OverseenState = (typeof AGENT_STATES)[number]

export interface OverseenAgent {
  readonly sessionId: SessionId
  readonly title?: string
  readonly issueId?: string
  readonly issueRef?: string
  readonly issueTitle?: string
  readonly issueStage?: string
  readonly state: OverseenState
  /** Why it counts as that. */
  readonly why?: string
  /** Since when: its last activity while it works, else when it stopped. */
  readonly since?: string
}

export const OverseerAgentsInput = z.object({ state: z.enum(AGENT_STATES).optional() }).strict()

/** A turn runs, or its subagents do. */
const turnRuns = (row: SessionRow): boolean => {
  const agentState = row.agentState ?? undefined
  return (
    agentState !== undefined &&
    (isAgentComputing({ status: row.status, archived: row.archived, agentState }) ||
      Boolean(agentState.awaitingSubagents))
  )
}

/** Silent this long in its turn, a working agent is stuck: what its starting monitor uses too. */
const QUIET_AFTER_MS = 20 * 60_000

/** The person's running agents. On a closed task only those that work: an idle one there has
 *  nothing left to look after. */
export async function overseerAgents(
  { store, services }: OverseerReadPorts,
  person: UserId,
  input: z.infer<typeof OverseerAgentsInput> = {},
  now = Date.now(),
): Promise<OverseenAgent[]> {
  const running = (await runningOf(store, person)).filter(
    (row) => !row.role && row.agentKind !== 'shell',
  )
  const issues = await store.issues.getIssues(running.flatMap((row) => row.issueId ?? []))
  const rows = running.filter((row) => {
    const issue = row.issueId ? issues.get(row.issueId) : undefined
    return !issue || !isIssueClosed(issue) || row.status === 'starting' || turnRuns(row)
  })
  const activity = await store.savedReadings.sessionActivities(rows.map((row) => row.id))
  const connected = await services.machines.connectedSet()
  const prefixOf = await store.repos.prefixResolver()

  const judge = (row: SessionRow): Pick<OverseenAgent, 'state' | 'why' | 'since'> => {
    const agentState = row.agentState ?? undefined
    if (row.status === 'starting')
      return { state: 'working', why: 'it is starting', since: row.lastActiveAt }
    if (!connected.has(row.machineId))
      return { state: 'stuck', why: 'its machine is not connected', since: row.lastActiveAt }
    const facts = { status: row.status, archived: row.archived, lastActiveAt: row.lastActiveAt }
    if (agentState && turnRuns(row)) {
      const at = agentActivityAt({ ...facts, agentState }, activity.get(row.id)?.value.activityAt)
      const quiet = at === undefined ? 0 : now - at
      const since = at === undefined ? {} : { since: iso(at) }
      return quiet >= QUIET_AFTER_MS
        ? {
            state: 'stuck',
            why: `its turn is silent for ${Math.floor(quiet / 60_000)} min`,
            ...since,
          }
        : { state: 'working', ...since }
    }
    const since = agentState?.since ?? row.lastActiveAt
    if (usageLimitStop(agentState))
      return { state: 'idle', why: 'its plan is used up; it goes on at the reset', since }
    const stopped = stoppedWithWorkLeft(row, now)
    const issue = row.issueId ? issues.get(row.issueId) : undefined
    return {
      state:
        stopped &&
        (agentState?.phase === 'errored' ||
          agentState?.phase === 'needs_user' ||
          (issue !== undefined && isOpenWork(issue)))
          ? 'stuck'
          : 'idle',
      ...(stopped ? { why: stopped.why } : {}),
      since,
    }
  }

  return rows
    .map((row): OverseenAgent => {
      const issue = row.issueId ? issues.get(row.issueId) : undefined
      const prefix = issue ? prefixOf(issue.repoPath) : undefined
      return {
        sessionId: row.id,
        ...(row.name || row.title ? { title: firstLine(row.name || row.title, 80) } : {}),
        ...(issue
          ? {
              issueId: issue.id,
              issueRef: prefix ? formatIssueRef(prefix, issue.seq) : `#${issue.seq}`,
              issueTitle: firstLine(issue.title, 80),
              issueStage: issue.stage,
            }
          : {}),
        ...judge(row),
      }
    })
    .filter((agent) => input.state === undefined || agent.state === input.state)
    .sort(
      (a, b) =>
        AGENT_STATES.indexOf(a.state) - AGENT_STATES.indexOf(b.state) ||
        (a.since ?? '').localeCompare(b.since ?? ''),
    )
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export interface PromptForOverseer {
  readonly id: string
  readonly sessionId: SessionId
  /** The prompt with its options, as the overseer is told of it. */
  readonly lines: readonly string[]
  /** Podium holds it for the person from then on, unless it is decided. */
  readonly heldAt?: string
  /** The overseer's answer is on its way to the session. */
  readonly answered?: true
}

export interface OverseerPrompts {
  /** The overseer decides these. */
  readonly yours: readonly PromptForOverseer[]
  /** These wait for the person. */
  readonly held: readonly OverseerEntryWire[]
}

export async function overseerPrompts(
  { store }: Pick<OverseerReadPorts, 'store'>,
  person: UserId,
): Promise<OverseerPrompts> {
  const run = await store.overseer.openRun(person)
  // Nobody decides for a person who is present; what is held still waits for them.
  const held = run ? (await itemsOf(store, run)).filter((item) => item.promptId) : []
  if (!run || run.handoverAskedAt !== null || !(await isAwayNow(store, person)))
    return { yours: [], held }
  const { prompts } = await openPrompts(
    store,
    person,
    await runningOf(store, person),
    run.sessionId as SessionId | null,
  )
  const policy = await awayPolicyOf(store, person)
  const waiting = new Set(held.map((item) => item.promptId))
  // What the look told the overseer of: with it the prompts Podium could not answer itself.
  const told = await toldPrompts(store, person)
  const yours = prompts.filter((prompt) => {
    if (waiting.has(prompt.id) || prompt.row.id === run.sessionId) return false
    const { by } = decisionOn(prompt, policy)
    return by === 'overseer' || (by === 'accept' && told[prompt.id] !== undefined)
  })
  const attempts = new Map(
    yours.flatMap(({ id }) =>
      Array.from({ length: ANSWER_ATTEMPTS }, (_, n) => [
        answerEffectId('overseer-answer', id, n),
        id,
      ]),
    ),
  )
  const answered = new Set(
    (await store.effects.getMany([...attempts.keys()]))
      .filter((effect) => effect.finishedAt === undefined)
      .map((effect) => attempts.get(effect.id)),
  )
  return {
    yours: yours.map((prompt) => {
      const at = told[prompt.id]?.at
      return {
        id: prompt.id,
        sessionId: prompt.row.id,
        lines: promptLines(prompt, true),
        ...(answered.has(prompt.id)
          ? { answered: true as const }
          : at === undefined
            ? {}
            : { heldAt: iso(at + HOLD_AFTER_MS) }),
      }
    }),
    held,
  }
}

const toldPrompts = async (store: SessionStore, person: UserId): Promise<AwayWatch['prompts']> =>
  (await awayWatchOf(store, person))?.prompts ?? {}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface OverseerStatus extends AwayStatus {
  readonly runId?: string
  readonly sessionId?: SessionId
  readonly starts?: number
  /** The person's words to every overseer and to this one. */
  readonly instructions?: string
  readonly items: readonly OverseerEntryWire[]
  readonly agents: Readonly<Record<OverseenState, number>>
  /** How many prompts and offers the overseer has to decide. */
  readonly prompts: number
}

export async function overseerStatus(
  ports: OverseerReadPorts,
  person: UserId,
): Promise<OverseerStatus> {
  const { status, run, items, chosen } = await awayAnd(ports.store, person)
  const instructions = [chosen.get('away.thisTime.instructions'), chosen.get('away.instructions')]
    .filter((text): text is string => typeof text === 'string' && text.trim() !== '')
    .join('\n\n')
  const agents = { stuck: 0, idle: 0, working: 0 }
  for (const { state } of await overseerAgents(ports, person)) agents[state]++
  const { yours } = await overseerPrompts(ports, person)
  return {
    ...status,
    ...(run
      ? {
          runId: run.id,
          starts: run.starts,
          ...(run.sessionId ? { sessionId: run.sessionId } : {}),
        }
      : {}),
    ...(instructions ? { instructions } : {}),
    items,
    agents,
    prompts: yours.filter((prompt) => !prompt.answered).length,
  }
}

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

export const OverseerLogInput = z
  .object({
    /** Only entries after this one. */
    since: z.string().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict()

export interface OverseerLogAnswer {
  readonly runId: string
  readonly entries: readonly OverseerEntryWire[]
  /** What people call the sessions and tasks of `entries`. */
  readonly names: LogNames
}

type LogStore = Pick<SessionStore, 'overseer' | 'sessions' | 'issues' | 'repos'>

/** One page of a run's log, oldest first. */
async function logOf(
  store: LogStore,
  run: OverseerRunRow,
  { since, limit = 100 }: z.infer<typeof OverseerLogInput>,
): Promise<OverseerLogAnswer> {
  const entries = await store.overseer.entries(run)
  // Reading on from an entry goes forward; without one it is the newest.
  const page =
    since === undefined
      ? entries.slice(-limit)
      : entries.filter((entry) => entry.id > since).slice(0, limit)
  return {
    runId: run.id,
    entries: page.map(overseerEntryWireOf),
    names: await namesIn(store, page),
  }
}

/** The calling overseer's own log; also while it writes its handover. */
export async function overseerLog(
  store: LogStore,
  caller: { readonly sessionId: SessionId; readonly person: UserId },
  input: z.infer<typeof OverseerLogInput>,
): Promise<OverseerLogAnswer | undefined> {
  const run = await store.overseer.openRun(caller.person)
  return run?.sessionId === caller.sessionId ? await logOf(store, run, input) : undefined
}

export interface PersonLogAnswer extends OverseerLogAnswer {
  readonly startedAt: string
  readonly endedAt?: string
  readonly handover?: string
  /** Everything that waits for the person, however long ago it was left. */
  readonly items: readonly OverseerEntryWire[]
}

/** A person's log: the open run's, or the last one's with its handover. */
export async function personLog(
  store: SessionStore,
  person: UserId,
  input: z.infer<typeof OverseerLogInput>,
): Promise<PersonLogAnswer | null> {
  const run = (await store.overseer.openRun(person)) ?? (await store.overseer.lastHandover(person))
  if (run === undefined) return null
  const log = await logOf(store, run, input)
  const items = await itemsOf(store, run)
  return {
    ...log,
    names: await namesIn(store, [...log.entries, ...items]),
    startedAt: run.startedAt,
    ...(run.endedAt !== null ? { endedAt: run.endedAt } : {}),
    ...(run.handover !== null ? { handover: run.handover } : {}),
    items,
  }
}
