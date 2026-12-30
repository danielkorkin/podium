/**
 * THE TIME FAMILY (POD-158): timers, and work that is stuck or has run out.
 *
 * One job per monitor (`monitors.clock`, its key the monitor's id) looks at the rows, raises what is
 * there and schedules its next look at the first moment there can be something new. A session that is
 * not working yet cannot have been quiet for 20 minutes before 20 minutes from now, so such a monitor
 * looks once in that time. Only `work.idle` looks every minute, since its answer can change at once.
 *
 * The occurrences name their monitor, so the engine does not match sources for them: `watched` does,
 * by the engine's rules, and only among the sessions of the subscriber's own person.
 */
import {
  type AgentComputingFields,
  agentActivityAt,
  asIssueId,
  isAgentComputing,
  isAgentConfirmedComputing,
  isTurnOpen,
  monitorDurationMs,
  monitorSetting,
} from '@podium/model'
import { z } from 'zod'
import type { ApiServices } from '../../../api-services'
import type { SessionRow, SessionStore, Subscription } from '../../../store'
import type { SessionStatusPersisted } from '../../../store/types'
import { type JobKindRef, jobKinds } from '../../jobs/kinds'
import { scheduleJob } from '../../jobs/schedule'
import { tellsItsEnd } from '../agent-timer'
import { NOTICE_KEEP_MS } from '../delivery'
import type { MonitorOccurrence, MonitorSource } from '../occurrence'
import { type ResolvedSubscriber, resolveSubscriber } from '../subscriber'

const MINUTE = 60_000
/** A start that takes longer than this is no work under way. */
const START_TAKES_MS = 10 * MINUTE

/** What no row says: since when too few agents work, and whether that was told. */
const Clock = z.object({ since: z.number().int(), told: z.boolean() })
type Clock = z.infer<typeof Clock>

export const MONITOR_CLOCK_JOB: JobKindRef<Clock | undefined> = {
  kind: 'monitors.clock',
  lane: 'worker',
  payload: Clock.optional(),
}

/** What one look found. Without `next` the monitor has nothing more to wait for. */
interface Look {
  readonly found: readonly MonitorOccurrence[]
  readonly next?: number
  readonly clock?: Clock
  /** It is over and told: remove it. */
  readonly over?: true
}

interface Looking {
  readonly store: SessionStore
  readonly services: ApiServices
  readonly monitor: Subscription
  readonly now: number
  readonly clock: Clock | undefined
}

const iso = (ms: number): string => new Date(ms).toISOString()
const utc = (ms: number): string => `${iso(ms).slice(0, 16).replace('T', ' ')} UTC`

/** `2h 5m`, `20m`. */
function spanText(ms: number): string {
  const minutes = Math.floor(ms / MINUTE)
  const hours = Math.floor(minutes / 60)
  return [
    ...(hours ? [`${hours}h`] : []),
    ...(minutes % 60 || !hours ? [`${minutes % 60}m`] : []),
  ].join(' ')
}

const spanOf = (monitor: Subscription, key: string): number =>
  monitorDurationMs(monitorSetting(monitor, key) ?? '') ?? 60 * MINUTE

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

/** The last beat of a `timer.every` at `now`: a multiple of its span, counted from when it was added. */
function beatOf(monitor: Subscription, now: number): { beat: number; at: number; next: number } {
  const every = spanOf(monitor, 'every')
  const start = Date.parse(monitor.createdAt)
  const beat = Math.max(0, Math.floor((now - start) / every))
  return { beat, at: start + beat * every, next: start + (beat + 1) * every }
}

/** Its next beat, or the end it has to tell of when that comes first. */
const nextBeatOf = (monitor: Subscription, now: number): number => {
  const { next } = beatOf(monitor, now)
  return tellsItsEnd(monitor) ? Math.min(next, Date.parse(monitor.expiresAt as string)) : next
}

const timeOf = (monitor: Subscription): number => Date.parse(monitorSetting(monitor, 'at') ?? '')

async function lookAtTime({ store, monitor, now }: Looking): Promise<Look> {
  const at = timeOf(monitor)
  if (now < at) return { found: [], next: at }
  const key = `at:${iso(at)}`
  const told = (await store.monitorNotices.recent(monitor.id, 100)).find(
    (notice) => notice.occurrence === key,
  )
  // It stays until its one notice is sent, then it is over.
  if (told && told.state !== 'pending') return { found: [], over: true }
  if (told) return { found: [], next: Math.max(Date.parse(told.dueAt), now) + MINUTE }
  return {
    found: [
      {
        event: monitor.event,
        key,
        at: iso(at),
        monitorId: monitor.id,
        facts: { name: `The timer for ${utc(at)}` },
      },
    ],
    next: now + MINUTE,
  }
}

async function lookAtBeat({ monitor, now }: Looking): Promise<Look> {
  const { beat, at } = beatOf(monitor, now)
  const facts = { name: `The timer that comes every ${monitorSetting(monitor, 'every')}` }
  // Beats that passed while the server was down are one.
  return {
    found: beat
      ? [
          {
            event: monitor.event,
            key: `every:${iso(at)}`,
            at: iso(at),
            monitorId: monitor.id,
            facts,
          },
        ]
      : [],
    next: nextBeatOf(monitor, now),
  }
}

// ---------------------------------------------------------------------------
// The sessions a monitor is about
// ---------------------------------------------------------------------------

/**
 * The agents in these statuses that `monitor` watches, of its own person and without itself;
 * `undefined` when it has no person or no source, which is not the same as nobody working.
 */
async function watched(
  store: SessionStore,
  monitor: Subscription,
  subscriber: ResolvedSubscriber | undefined,
  statuses: readonly SessionStatusPersisted[],
): Promise<SessionRow[] | undefined> {
  const userId = subscriber?.userId
  if (!subscriber || !userId) return undefined
  const theirs = (await store.sessions.sessionsWithStatuses(statuses)).filter(
    (row) =>
      row.ownerUserId === userId &&
      row.agentKind !== 'shell' &&
      !row.archived &&
      row.id !== monitor.subscriberId,
  )
  const { sourceKind, sourceRef } = monitor
  switch (sourceKind) {
    case 'mine':
      return sourceRef === userId ? theirs : undefined
    case 'session':
      return theirs.filter((row) => row.id === sourceRef)
    case 'issue':
      return theirs.filter((row) => row.issueId === sourceRef)
    case 'relationship': {
      const anchor =
        monitor.subscriberKind === 'issue' ? monitor.subscriberId : subscriber.sessions[0]?.issueId
      if (!anchor) return undefined
      if (sourceRef === 'my-subtree') {
        const below = new Set<string>(await store.issues.subtreeIds(asIssueId(anchor)))
        below.delete(anchor)
        return theirs.filter((row) => row.issueId && below.has(row.issueId))
      }
      const issues = await store.issues.getIssues(theirs.flatMap((row) => row.issueId ?? []))
      return theirs.filter((row) => row.issueId && issues.get(row.issueId)?.parentId === anchor)
    }
    default:
      return undefined
  }
}

// ---------------------------------------------------------------------------
// Stuck work
// ---------------------------------------------------------------------------

/** What the shared rules about a working agent read. */
const computing = (row: SessionRow): AgentComputingFields => ({
  status: row.status,
  archived: row.archived,
  lastActiveAt: row.lastActiveAt,
  agentState: row.agentState ?? undefined,
})

const turnStart = (row: SessionRow): number =>
  Date.parse(row.agentState?.turnStartedAt ?? row.agentState?.since ?? '')

/**
 * Since when each session is quiet, in its turn or without a commit; that moment names the
 * occurrence. A session that is left out cannot be judged.
 */
type Since = (
  store: SessionStore,
  rows: readonly SessionRow[],
) => Promise<ReadonlyMap<string, number>>

const SINCE: Readonly<Record<string, Since>> = {
  'session.quiet': async (store, rows) => {
    const saved = await store.savedReadings.sessionActivities(rows.map((row) => row.id))
    return new Map(
      rows.flatMap((row) => {
        const at = agentActivityAt(computing(row), saved.get(row.id)?.value.activityAt)
        return at === undefined ? [] : [[row.id, at] as const]
      }),
    )
  },
  'session.long_turn': async (_store, rows) => new Map(rows.map((row) => [row.id, turnStart(row)])),
  'session.no_commit': async (store, rows) => {
    const ids = rows.flatMap((row) => row.issueId ?? [])
    const issues = await store.issues.getIssues(ids)
    const git = await store.issues.gitStates.getMany(ids)
    return new Map(
      rows.flatMap((row) => {
        // In a shared checkout the last commit may be anybody's.
        if (!row.issueId || !issues.get(row.issueId)?.worktreePath) return []
        const commit = Date.parse(git.get(row.issueId)?.lastCommitAt ?? '')
        const start = turnStart(row)
        return [[row.id, commit > start ? commit : start] as const]
      }),
    )
  },
}

async function lookAtSessions({ store, services, monitor, now }: Looking): Promise<Look> {
  const span = spanOf(monitor, 'for')
  const subscriber = await resolveSubscriber(services.monitors.delivery, monitor)
  // An agent whose machine is away is not known to work: that is `machine.offline`.
  const connected = await services.machines.connectedSet()
  const working = ((await watched(store, monitor, subscriber, ['live'])) ?? []).filter(
    (row) =>
      connected.has(row.machineId) &&
      isAgentComputing(computing(row)) &&
      isTurnOpen(row.agentState),
  )
  const since = await SINCE[monitor.event]?.(store, working)
  const found: MonitorOccurrence[] = []
  let next = now + span
  for (const row of working) {
    const from = since?.get(row.id) ?? Number.NaN
    if (Number.isNaN(from)) continue
    if (from + span > now) next = Math.min(next, from + span)
    // Its notice is forgotten after this long, and the same occurrence must not be told again.
    else if (now - (from + span) < NOTICE_KEEP_MS)
      found.push({
        event: monitor.event,
        key: `${monitor.event}:${row.id}:${iso(from)}`,
        at: iso(now),
        monitorId: monitor.id,
        sessionId: row.id,
        facts: { lasted: spanText(now - from) },
      })
  }
  return { found, next: Math.max(next, now + MINUTE / 2) }
}

async function lookAtIdle({ store, services, monitor, now, clock }: Looking): Promise<Look> {
  const below = Number(monitorSetting(monitor, 'below'))
  const span = spanOf(monitor, 'for')
  const subscriber = await resolveSubscriber(services.monitors.delivery, monitor)
  // Those who would be told do not count: a notice starts a turn, and its end would be news again.
  const told = new Set<string>(subscriber?.sessions.map((s) => s.sessionId))
  const seen = await watched(store, monitor, subscriber, ['starting', 'live'])
  if (!seen) return { found: [], next: now + MINUTE }
  const rows = seen.filter((row) => !told.has(row.id))
  const connected = await services.machines.connectedSet()
  const activity = await store.savedReadings.sessionActivities(rows.map((row) => row.id))
  const works = (row: SessionRow): boolean =>
    row.status === 'starting'
      ? now - Date.parse(row.lastActiveAt) < START_TAKES_MS
      : isAgentConfirmedComputing(
          { ...computing(row), reconnecting: !connected.has(row.machineId) },
          now,
          activity.get(row.id)?.value.activityAt,
        )
  const working = rows.filter(works).length
  if (working >= below) return { found: [], next: now + MINUTE }
  // A turn that began and ended between two looks was work too: what follows it is a new pause.
  const between = clock
    ? rows.filter((row) => !works(row) && turnStart(row) > clock.since).length
    : 0
  const same = clock !== undefined && working + between < below
  const since = same ? clock.since : now
  if (same && clock.told) return { found: [], next: now + MINUTE, clock }
  if (now - since < span) return { found: [], next: since + span, clock: { since, told: false } }
  return {
    found: [
      {
        event: monitor.event,
        key: `idle:${iso(since)}`,
        at: iso(now),
        monitorId: monitor.id,
        ...(monitor.sourceKind === 'issue' ? { issueId: asIssueId(monitor.sourceRef) } : {}),
        facts: {
          name:
            monitor.sourceKind === 'mine'
              ? 'All your work'
              : monitor.sourceRef === 'my-children'
                ? 'The children of your task'
                : 'The tasks under yours',
          working: String(working),
          below: String(below),
        },
      },
    ],
    next: now + MINUTE,
    clock: { since, told: true },
  }
}

const LOOKS: Readonly<Record<string, (looking: Looking) => Promise<Look>>> = {
  'timer.at': lookAtTime,
  'timer.every': lookAtBeat,
  'session.quiet': lookAtSessions,
  'session.long_turn': lookAtSessions,
  'session.no_commit': lookAtSessions,
  'work.idle': lookAtIdle,
}

// ---------------------------------------------------------------------------
// The job
// ---------------------------------------------------------------------------

async function lookAgain(
  store: SessionStore,
  monitorId: string,
  at: number,
  clock: Clock | undefined,
): Promise<void> {
  await scheduleJob(store.database, MONITOR_CLOCK_JOB, {
    workspaceId: store.workspaceId,
    key: monitorId,
    payload: clock,
    due: { at },
  })
}

export const MONITOR_CLOCK_JOB_KIND = jobKinds.define({
  ...MONITOR_CLOCK_JOB,
  maxItems: 1,
  // A clock that gave up would be a monitor that is on and silent: it keeps trying, slower.
  retry: { limit: 1_000, baseMs: 5_000, maxMs: 5 * MINUTE },
  run: async (ctx) => {
    const { store } = ctx
    const services = await ctx.services?.()
    if (!store || !services) throw new Error(`${ctx.kind} runs where a workspace's services are`)
    const { engine, delivery } = services.monitors
    const ending = await engine.ending(ctx.key)
    if (ending)
      return await ctx.commit(async () => await engine.tellEnd(ending.monitor, ending.why), 'done')
    const monitor = await engine.active(ctx.key)
    const look = monitor && LOOKS[monitor.event]
    if (!look) return 'done'
    const { found, next, clock, over } = await look({
      store,
      services,
      monitor,
      now: delivery.now(),
      clock: ctx.payload,
    })
    return await ctx.commit(async () => {
      if (over) await delivery.removeMonitor(monitor.id)
      await engine.raise(found)
      if (next !== undefined) await lookAgain(store, monitor.id, next, clock)
    }, 'done')
  },
})

export const timeSource: MonitorSource = {
  family: 'time',
  started: async (store, monitor) => {
    const now = Date.now()
    let at = now
    if (monitor.event === 'timer.every') at = nextBeatOf(monitor, now)
    if (monitor.event === 'timer.at') {
      at = timeOf(monitor)
      // It passed while its session was away. One that had passed when it was added is due at once.
      if (Math.max(at, Date.parse(monitor.createdAt)) < now - MINUTE) return
    }
    // A job already there keeps what it knows, and the earlier due time.
    const job = await store.database.jobs.get(store.workspaceId, MONITOR_CLOCK_JOB.kind, monitor.id)
    const known = Clock.safeParse(JSON.parse(job?.payloadJson ?? 'null'))
    await lookAgain(store, monitor.id, at, known.success ? known.data : undefined)
  },
}
