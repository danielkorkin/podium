/**
 * ONE MONITOR OF A PLAN OR A MACHINE (POD-160): `monitors.limits`, a job for each monitor, keyed by
 * its id. A run reads what the event is about, for the monitor's own person only, applies it to
 * what the last run left (`limits.ts`), raises what opened or closed, and schedules the next run.
 *
 * WHAT IT READS. A plan: the quota each machine last reported, and the limit a session met on a
 * credential. A machine's connection: its `machine_links` row. Its disk and memory are saved
 * nowhere, so the machine is asked (`host.memory-breakdown`, the question behind the memory panel),
 * by one job for each machine: once in five minutes however many monitors watch it, and not at all
 * when none does. A machine that is asleep or does not answer is no news.
 *
 * WHO IS TOLD. A plan is its owner's: a person who was only given the use of a credential is not told
 * how much of it is left. A sign-in of a machine's own is its custodian's, as in `limitOffer`. A
 * machine is told of to a person who may use it now.
 */
import { createHash } from 'node:crypto'
import { createLogger } from '@podium/logger'
import {
  type AgentQuotaWire,
  asMachineId,
  MACHINE_LOW_PERCENT,
  type MachineId,
  PLAN_NEAR_PERCENT,
  quotaAccountKey,
  type UserId,
} from '@podium/model'
import { DEFAULT_HOME_ID, type HostMemoryBreakdown, MACHINE_QUERY_KINDS } from '@podium/protocol'
import type { SessionStore, Subscription } from '../../../store'
import { homeHarnessFor } from '../../credentials/home-removers'
import { listCredentials } from '../../credentials/list'
import { type JobKind, type JobKinds, type JobRunContext, jobKinds } from '../../jobs/kinds'
import { scheduleJob } from '../../jobs/schedule'
import { memberMayUseMachine } from '../../machine-queries/stored-access'
import { gatingWindows, usedUp } from '../../sessions/after-limit'
import { loginRef } from '../login-ref'
import type { MonitorOccurrence } from '../occurrence'
import { watchRefusal } from '../rights'
import { resolveSubscriber } from '../subscriber'
import {
  applyLooks,
  LIMITS_JOB,
  type LimitsState,
  type Look,
  MACHINE_LEVELS_JOB,
  MachineLevels,
  RESET_MARGIN_MS,
  type Turn,
} from './limits'

const log = createLogger('server:monitors')

const MINUTE = 60_000
/** A machine that reconnects within this time was not offline: an update, a restart of the server. */
export const OFFLINE_AFTER_MS = 2 * MINUTE
/** Low at two looks in a row: a build that fills the memory for a moment does not count. */
const LOW_FOR_MS = 4 * MINUTE
/** How far usage must fall before going over the mark again counts as another time. */
const FALLEN_POINTS = 5

interface WatchedEvent {
  readonly everyMs: number
  /** The moment of an episode that this event is. */
  readonly on: Turn['what']
  readonly graceMs?: number
  readonly silentStart?: true
  look(about: About): Promise<Found>
}

interface About {
  readonly store: SessionStore
  readonly monitor: Subscription
  readonly user: UserId
  readonly at: number
}

interface Seen extends Look {
  readonly facts: Readonly<Record<string, string | undefined>> & { readonly name: string }
  /** The machine or plan it is about. */
  readonly place: string
}
type Subjects = ReadonlyMap<string, Seen>
interface Found {
  readonly seen: Subjects
  /** Machines whose levels are not known or too old. */
  readonly ask?: readonly MachineId[]
  readonly nextAt?: number
}

const percentOf = (monitor: Subscription, standard: number): number => {
  const asked = Number(monitor.filter?.percent ?? standard)
  return Math.min(100, Math.max(1, Number.isFinite(asked) ? asked : standard))
}

const level = (used: number, mark: number): Look['now'] =>
  used >= mark ? 'on' : used < mark - FALLEN_POINTS ? 'off' : 'unknown'

// ---- Plans ----

interface Plan {
  readonly id: string
  readonly name: string
  /** What a `plan` monitor may call it: the credential, or a machine's own sign-in. */
  readonly refs: readonly string[]
  readonly limitedUntil?: number
  /** The newest reading that could be read. */
  readonly quota?: AgentQuotaWire
}

const newest = (quotas: readonly AgentQuotaWire[]): AgentQuotaWire | undefined =>
  quotas.reduce<AgentQuotaWire | undefined>(
    (best, quota) =>
      quota.status !== 'ok' || (best && best.fetchedAt >= quota.fetchedAt) ? best : quota,
    undefined,
  )

/** The plans that are this person's own, with what is known of them. */
async function plansOf({ store, monitor, user, at }: About): Promise<Plan[]> {
  const views = (await listCredentials(store, user)).filter(
    (view) => view.access === 'owner' && view.status !== 'revoked',
  )
  const custody = await store.machines.custodyMachineIds(user)
  const readings = await store.quotaHistory.readings([
    ...new Set([
      ...custody,
      ...views.flatMap((view) => view.homes.map((home) => asMachineId(home.machineId))),
    ]),
  ])
  const plans: Plan[] = []
  const claimed = new Set<string>()
  for (const view of views) {
    const agent = homeHarnessFor(view.type)
    const homes = agent ? view.homes.filter((home) => home.state === 'in') : []
    const quotas = homes.flatMap((home) => {
      claimed.add(`${home.machineId} ${agent} ${home.homeId}`)
      const machine = readings.find((reading) => reading.machineId === home.machineId)
      return (machine?.agents ?? []).filter(
        (quota) => quota.agent === agent && (quota.homeId ?? DEFAULT_HOME_ID) === home.homeId,
      )
    })
    const quota = newest(quotas)
    const limitedUntil = Date.parse(view.limitReachedUntil ?? '')
    plans.push({
      id: view.id,
      name: `Plan "${view.label}"`,
      refs: [
        view.id,
        ...homes.flatMap((home) =>
          agent && home.homeId === DEFAULT_HOME_ID ? [loginRef(home.machineId, agent)] : [],
        ),
      ],
      ...(limitedUntil > at ? { limitedUntil } : {}),
      ...(quota ? { quota } : {}),
    })
  }
  // The machines' own sign-ins that no credential stands for. Two on one account are one plan.
  const own = new Map<string, { quotas: AgentQuotaWire[]; refs: string[]; name: string }>()
  for (const machine of readings) {
    if (!custody.includes(machine.machineId)) continue
    for (const quota of machine.agents) {
      if ((quota.homeId ?? DEFAULT_HOME_ID) !== DEFAULT_HOME_ID) continue
      if (claimed.has(`${machine.machineId} ${quota.agent} ${DEFAULT_HOME_ID}`)) continue
      const account = quotaAccountKey(quota.agent, quota.account?.email, machine.machineId)
      const entry = own.get(account) ?? {
        quotas: [],
        refs: [],
        name: `The ${quota.agent} plan signed in on "${machine.machineName}"`,
      }
      entry.quotas.push(quota)
      entry.refs.push(loginRef(machine.machineId, quota.agent))
      own.set(account, entry)
    }
  }
  for (const [account, { quotas, refs, name }] of own) {
    const quota = newest(quotas)
    // The account's e-mail address stays out of the job row and the notice.
    const id = `login:${createHash('sha256').update(account).digest('hex').slice(0, 16)}`
    plans.push({ id, name, refs, ...(quota ? { quota } : {}) })
  }
  return monitor.sourceKind === 'mine'
    ? plans
    : plans.filter((plan) => plan.refs.includes(monitor.sourceRef))
}

const resetOf = (resetsAt: string): number | undefined => {
  const at = Date.parse(resetsAt)
  return Number.isFinite(at) ? at : undefined
}

async function planNear(about: About): Promise<Found> {
  const mark = percentOf(about.monitor, PLAN_NEAR_PERCENT)
  const found = new Map<string, Seen>()
  for (const plan of await plansOf(about))
    for (const window of plan.quota?.windows ?? []) {
      const until = resetOf(window.resetsAt)
      // It has reset since it was read: what is used now is not known.
      const past = until !== undefined && until <= about.at
      found.set(`${plan.id} ${window.key}`, {
        now: past ? 'unknown' : level(window.usedPercent, mark),
        until,
        place: plan.id,
        facts: {
          name: plan.name,
          window: `${window.label} limit`,
          used: String(Math.floor(window.usedPercent)),
        },
      })
    }
  return { seen: found }
}

async function planUsedUp(about: About): Promise<Found> {
  const found = new Map<string, Seen>()
  for (const plan of await plansOf(about)) {
    const full = usedUp(gatingWindows(plan.quota, about.at))
    const resets = [...full.map((w) => resetOf(w.resetsAt)), plan.limitedUntil].filter(
      (at) => at !== undefined,
    )
    const on = full.length > 0 || plan.limitedUntil !== undefined
    found.set(plan.id, {
      now: on ? 'on' : plan.quota ? 'off' : 'unknown',
      until: resets.length > 0 ? Math.max(...resets) : undefined,
      place: plan.id,
      facts: { name: plan.name },
    })
  }
  return { seen: found }
}

// ---- Machines ----

interface WatchedMachine {
  readonly id: MachineId
  readonly name: string
  readonly linked: boolean
  /** Asleep on purpose, or on its way up. */
  readonly paused: boolean
}

/** The machines this monitor is about that its person may use. */
async function machinesOf({ store, monitor, user }: About): Promise<WatchedMachine[]> {
  const ref = asMachineId(monitor.sourceRef)
  const ids =
    monitor.sourceKind === 'mine'
      ? await store.machines.custodyMachineIds(user)
      : (await memberMayUseMachine(store, user, ref))
        ? [ref]
        : []
  if (ids.length === 0) return []
  const rows = await store.machines.getMachines(ids)
  const linked = new Set(await store.machineLinks.machineIds())
  const cloud = new Map((await store.cloudMachines.ofMachines(ids)).map((c) => [c.machineId, c]))
  return ids.flatMap((id) => {
    const row = rows.get(id)
    if (!row || row.revokedAt) return []
    const power = cloud.get(id)
    const paused =
      power !== undefined &&
      (power.powerDesired !== 'awake' || !['awake', 'failed'].includes(power.powerObserved))
    return [{ id, name: row.name, linked: linked.has(id), paused }]
  })
}

async function machineOffline(about: About): Promise<Found> {
  const seen = new Map<string, Seen>()
  for (const machine of await machinesOf(about))
    seen.set(machine.id, {
      now: machine.linked ? 'off' : machine.paused ? 'paused' : 'on',
      place: machine.id,
      facts: { name: `Machine "${machine.name}"` },
    })
  return { seen }
}

const LEVELS_EVERY_MS = 5 * MINUTE
/** How long a monitor waits for an answer it asked for. */
const LEVELS_WAIT_MS = 15_000

/** The machine's last answer, `asking` while one is on its way, or undefined. */
async function levelsOf(
  store: SessionStore,
  machineId: MachineId,
  at: number,
): Promise<MachineLevels | 'asking' | undefined> {
  const job = await store.database.jobs.get(store.workspaceId, MACHINE_LEVELS_JOB.kind, machineId)
  if (!job || job.parkedAt !== null) return undefined
  if (job.payloadJson === null) return 'asking'
  const levels = MachineLevels.parse(JSON.parse(job.payloadJson))
  return at - levels.at < LEVELS_EVERY_MS ? levels : undefined
}

async function machineLow(about: About): Promise<Found> {
  const { store, monitor, at } = about
  const mark = percentOf(monitor, MACHINE_LOW_PERCENT)
  const seen = new Map<string, Seen>()
  const ask: MachineId[] = []
  let nextAt = at + LEVELS_EVERY_MS
  for (const machine of await machinesOf(about)) {
    const known =
      machine.linked && !machine.paused ? await levelsOf(store, machine.id, at) : 'silent'
    if (known === undefined) ask.push(machine.id)
    if (known === undefined || known === 'asking') nextAt = Math.min(nextAt, at + LEVELS_WAIT_MS)
    const levels = typeof known === 'object' ? known : undefined
    if (levels) nextAt = Math.min(nextAt, levels.at + LEVELS_EVERY_MS)
    for (const what of ['disk', 'memory'] as const) {
      const used = levels?.[what]
      seen.set(`${machine.id} ${what}`, {
        now: used === undefined ? 'unknown' : level(used, mark),
        at: levels?.at,
        place: machine.id,
        facts: {
          name: `Machine "${machine.name}"`,
          what,
          ...(used === undefined ? {} : { used: String(Math.floor(used)) }),
        },
      })
    }
  }
  return { seen, ask, nextAt }
}

const EVENTS: Readonly<Record<string, WatchedEvent>> = {
  'plan.near': { everyMs: 2 * MINUTE, on: 'opened', look: planNear },
  'plan.reached': { everyMs: 2 * MINUTE, on: 'opened', look: planUsedUp },
  'plan.reset': { everyMs: 2 * MINUTE, on: 'closed', look: planUsedUp },
  'machine.offline': {
    everyMs: MINUTE,
    on: 'opened',
    graceMs: OFFLINE_AFTER_MS,
    silentStart: true,
    look: machineOffline,
  },
  'machine.online': {
    everyMs: MINUTE,
    on: 'closed',
    graceMs: OFFLINE_AFTER_MS,
    silentStart: true,
    look: machineOffline,
  },
  'machine.low': { everyMs: LEVELS_EVERY_MS, on: 'opened', graceMs: LOW_FOR_MS, look: machineLow },
}

// ---- The job ----

const TEN_MINUTES = 10 * MINUTE

/**
 * Names an occurrence. A plan's own reset time, rounded since it moves by seconds, stays the same
 * when a paused monitor looks afresh; without one, the time it was first seen.
 */
function keyOf(event: string, { subject, what, episode }: Turn): string {
  const { since, until } = episode
  const when =
    what === 'opened' && until !== undefined
      ? `until:${Math.round(until / TEN_MINUTES) * TEN_MINUTES}`
      : `since:${since}`
  return `${event}:${subject}:${when}`
}

const minuteOf = (at: number): string =>
  `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`

interface Looked {
  readonly state: LimitsState
  readonly occurrences: readonly MonitorOccurrence[]
  readonly nextAt: number
  readonly ask: readonly MachineId[]
}

async function lookNow(event: WatchedEvent, about: About, before: LimitsState | undefined) {
  const { at, monitor, user } = about
  const { seen: subjects, ask = [], nextAt = at + event.everyMs } = await event.look(about)
  const { state, turns } = applyLooks(before, subjects, {
    at,
    ...(event.graceMs === undefined ? {} : { graceMs: event.graceMs }),
    ...(event.silentStart ? { silentStart: true } : {}),
  })
  const occurrences = turns
    .filter((turn) => turn.what === event.on)
    .flatMap((turn): MonitorOccurrence[] => {
      const seen = subjects.get(turn.subject)
      if (!seen) return []
      const { until } = turn.episode
      return [
        {
          event: monitor.event,
          key: keyOf(monitor.event, turn),
          at: new Date(at).toISOString(),
          monitorId: monitor.id,
          places: [seen.place],
          ownerUserId: user,
          facts: {
            ...seen.facts,
            ...(turn.what === 'opened' && until !== undefined ? { resets: minuteOf(until) } : {}),
          },
        },
      ]
    })
  // A reset is told when it comes, not at the look after it.
  const resets = Object.values(state).flatMap(({ until }) =>
    until === undefined ? [] : [until + RESET_MARGIN_MS],
  )
  return { state, occurrences, ask, nextAt: Math.min(nextAt, ...resets) } satisfies Looked
}

async function runLimits(ctx: JobRunContext<LimitsState | undefined>): Promise<undefined> {
  const services = await ctx.services?.()
  const { store } = ctx
  if (!store || !services) throw new Error(`${ctx.kind} runs where a workspace's services are`)
  const { engine, delivery } = services.monitors
  const monitor = await engine.active(ctx.key)
  const event = monitor && EVENTS[monitor.event]
  const at = delivery.now()
  let looked: Looked | undefined
  if (monitor && event) {
    const subscriber = await resolveSubscriber(delivery, monitor)
    const user = subscriber?.userId
    // Nothing is read for somebody who may not watch this now. It starts afresh once they may.
    const may = subscriber && user && !(await watchRefusal(store, monitor, subscriber))
    looked = may
      ? await lookNow(event, { store, monitor, user, at }, ctx.payload)
      : { state: {}, occurrences: [], ask: [], nextAt: at + event.everyMs }
  }
  return await ctx.commit(async () => {
    // Asked again where the run is finished: a monitor turned on again meanwhile finds this job.
    if (!looked || !(await engine.active(ctx.key))) return
    await engine.raise(looked.occurrences)
    // Read again in this transaction: of two monitors that found nothing, one asks.
    for (const machineId of looked.ask)
      if ((await levelsOf(store, machineId, at)) === undefined)
        await scheduleJob(store.database, MACHINE_LEVELS_JOB, {
          workspaceId: store.workspaceId,
          key: machineId,
          payload: undefined,
        })
    await scheduleJob(store.database, LIMITS_JOB, {
      workspaceId: store.workspaceId,
      key: ctx.key,
      payload: looked.state,
      due: { at: Math.max(looked.nextAt, at + 1) },
    })
  }, 'done')
}

/** As `df` counts the disk: the part kept for the system is not there to use. */
function levelsIn(answer: HostMemoryBreakdown, mac: boolean): Omit<MachineLevels, 'at'> {
  const { disk, memory } = answer
  const diskUsed = disk && (100 * disk.usedBytes) / (disk.usedBytes + disk.availableBytes)
  // A Mac reports only the memory nobody has touched, so it always looks full.
  const memoryUsed = mac ? undefined : 100 * (1 - memory.availableBytes / memory.totalBytes)
  return {
    ...(Number.isFinite(diskUsed) ? { disk: diskUsed } : {}),
    ...(Number.isFinite(memoryUsed) ? { memory: memoryUsed } : {}),
  }
}

async function runMachineLevels(ctx: JobRunContext<MachineLevels | undefined>): Promise<undefined> {
  const services = await ctx.services?.()
  const { store } = ctx
  if (!store || !services) throw new Error(`${ctx.kind} runs where a workspace's services are`)
  const { delivery } = services.monitors
  // An answer is kept until every monitor has read it, then the row ends.
  const keepMs = 2 * LEVELS_EVERY_MS
  let levels = ctx.payload
  if (levels && levels.at + keepMs <= delivery.now()) return undefined
  if (!levels) {
    const machineId = asMachineId(ctx.key)
    const machine = await store.machines.getMachine(machineId)
    const answer = await services.machineQueries
      .ask(MACHINE_QUERY_KINDS.hostMemoryBreakdown, machineId, {}, { signal: ctx.signal })
      .catch((err: unknown) => {
        log.debug('a machine did not say how full it is', { machineId, err })
        return undefined
      })
    ctx.signal.throwIfAborted()
    levels = {
      at: delivery.now(),
      ...(answer ? levelsIn(answer, machine?.inventory?.os === 'darwin') : {}),
    }
  }
  const kept = levels
  return await ctx.commit(async () => {
    await scheduleJob(store.database, MACHINE_LEVELS_JOB, {
      workspaceId: store.workspaceId,
      key: ctx.key,
      payload: kept,
      due: { at: kept.at + keepMs },
    })
  }, 'done')
}

export function defineMachineLevelsJob(registry: JobKinds): JobKind<MachineLevels | undefined> {
  return registry.define({ ...MACHINE_LEVELS_JOB, maxItems: 1, run: runMachineLevels })
}

/** Declare the kind with `registry`; tests pass their own registry. */
export function defineLimitsJob(registry: JobKinds): JobKind<LimitsState | undefined> {
  return registry.define({ ...LIMITS_JOB, maxItems: 1, run: runLimits })
}

/** The server's kinds. */
export const MACHINE_LEVELS_JOB_KIND = defineMachineLevelsJob(jobKinds)
export const LIMITS_JOB_KIND = defineLimitsJob(jobKinds)
