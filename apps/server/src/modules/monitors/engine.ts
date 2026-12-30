/**
 * THE MONITOR ENGINE (POD-155). A source reports what happened ({@link MonitorOccurrence}); this
 * finds the monitors that asked for it and saves one notice for each, with the job that sends them
 * (`delivery.ts`). Matching reads rows; no table is copied into memory.
 *
 * ONCE PER OCCURRENCE, AND EVERY OCCURRENCE. The notice's key is (monitor, occurrence), so a replayed
 * event tells nobody twice and a session that finishes twice in a day is told of twice. The built-in
 * nudges of the steward keep their own 24-hour fact claim; monitors do not use it.
 */
import { randomUUID } from 'node:crypto'
import {
  asIssueId,
  asSessionId,
  type IssueId,
  isIssueClosed,
  MONITOR_GROUP_MS,
  MONITOR_HOURLY_NOTICES,
  type MonitorFacts,
  monitorEventNames,
  monitorEventOf,
  monitorLine,
  monitorMatches,
} from '@podium/model'
import type { IssueRow, Subscription } from '../../store'
import { type NewMonitorNotice, TEST_OCCURRENCE } from '../../store/monitors'
import { scheduleJob } from '../jobs/schedule'
import type { SessionFacts } from '../sessions/facts'
import { tellsItsEnd } from './agent-timer'
import { deliveryKey, MONITOR_DELIVERY_JOB } from './delivery-job-ref'
import { ENDED_OCCURRENCE, ENDED_WITH_TASK, type MonitorOccurrence } from './occurrence'
import { canBeTold, type SubscriberReads } from './subscriber'

const HOUR_MS = 60 * 60_000

export interface MonitorEngineDeps extends SubscriberReads {
  /** A task's parents, nearest first. */
  ancestorIds(id: IssueId): Promise<readonly string[]>
  /** How a task is called: `POD-12`. */
  issueRef(issue: IssueRow): Promise<string>
  now(): number
}

/** What the engine read about one occurrence. */
interface Seen {
  readonly occurrence: MonitorOccurrence
  readonly names: readonly string[]
  readonly facts: MonitorFacts
  readonly session?: SessionFacts | undefined
  readonly issueId?: IssueId | undefined
  readonly ancestors: readonly string[]
  readonly ownerUserId?: string | undefined
}

export const isExpired = (sub: Pick<Subscription, 'expiresAt'>, now: number): boolean =>
  sub.expiresAt !== undefined && Date.parse(sub.expiresAt) <= now

export class MonitorEngine {
  constructor(private readonly deps: MonitorEngineDeps) {}

  /** Save a notice for every monitor that asked for one of these. Safe to repeat. */
  async raise(occurrences: readonly MonitorOccurrence[]): Promise<void> {
    if (occurrences.length === 0) return
    const seen = await this.read(occurrences)
    const monitors = await this.candidates(seen)
    if (monitors.length === 0) return
    const subscribers = await this.subscriberSessions(monitors, seen)
    const now = this.deps.now()
    const wanted = seen.flatMap((one) =>
      monitors
        .filter((monitor) => !isExpired(monitor, now) && asksFor(monitor, one, subscribers))
        .map((monitor) => ({ monitor, one })),
    )
    if (wanted.length === 0) return
    const texts = new Map<Seen, string>()
    for (const { one } of wanted) if (!texts.has(one)) texts.set(one, await this.textOf(one))
    await this.save(
      wanted.map(({ monitor, one }) => ({ monitor, one, text: texts.get(one)! })),
      now,
    )
  }

  /**
   * The monitor, while it is on: there, enabled, not over, and its session not exited. A source's due
   * job asks this first and schedules no further run when it gets nothing. A parked session's
   * monitors are on: `--wake` is for it.
   */
  async active(monitorId: string): Promise<Subscription | undefined> {
    const monitor = await this.deps.store.events.getSubscription(monitorId)
    if (!monitor?.enabled || isExpired(monitor, this.deps.now())) return undefined
    if (monitor.subscriberKind === 'issue') return monitor
    const [session] = await this.deps.sessionsByIds([asSessionId(monitor.subscriberId)])
    return session && canBeTold(session) ? monitor : undefined
  }

  /** A monitor that has just ended and says so (`agent-timer.ts`), and why. One whose session has
   *  exited says it when that session runs again. */
  async ending(
    monitorId: string,
  ): Promise<{ monitor: Subscription; why: 'time' | 'task' } | undefined> {
    const monitor = await this.deps.store.events.getSubscription(monitorId)
    if (!monitor?.enabled || !tellsItsEnd(monitor)) return undefined
    const [session] = await this.deps.sessionsByIds([asSessionId(monitor.subscriberId)])
    if (!session || !canBeTold(session)) return undefined
    const issue = session.issueId ? await this.deps.issue(session.issueId) : undefined
    if (issue && isIssueClosed(issue)) return { monitor, why: 'task' }
    return isExpired(monitor, this.deps.now()) ? { monitor, why: 'time' } : undefined
  }

  /** The last notice of a monitor. In the caller's transaction. */
  async tellEnd(monitor: Subscription, why: 'time' | 'task'): Promise<void> {
    const again = `podium monitor add timer.every --every ${monitor.filter?.every} --wake`
    await this.sendNow(
      monitor,
      why === 'task' ? ENDED_WITH_TASK : `${ENDED_OCCURRENCE}time`,
      why === 'task'
        ? 'this timer has ended, because your task is finished'
        : `this timer has ended and does not come again. If you still need it: ${again}`,
    )
  }

  /** Send a sample notice of `monitor` now, the way a real one comes. In the caller's transaction. */
  async test(monitor: Subscription): Promise<void> {
    await this.sendNow(
      monitor,
      `${TEST_OCCURRENCE}${randomUUID()}`,
      'this is a test; nothing happened',
    )
  }

  private async sendNow(monitor: Subscription, occurrence: string, text: string): Promise<void> {
    const { store } = this.deps
    const now = this.deps.now()
    const at = new Date(now).toISOString()
    await store.monitorNotices.add({
      monitorId: monitor.id,
      occurrence,
      subscriberKind: monitor.subscriberKind,
      subscriberId: monitor.subscriberId,
      event: monitor.event,
      text,
      privateToUserId: null,
      sessionId: null,
      issueId: null,
      causedBySessionId: null,
      at,
      createdAt: at,
      dueAt: at,
      hourly: false,
    })
    await scheduleJob(store.database, MONITOR_DELIVERY_JOB, {
      workspaceId: store.workspaceId,
      key: deliveryKey(monitor),
      payload: undefined,
      due: { at: now },
    })
  }

  private async read(occurrences: readonly MonitorOccurrence[]): Promise<Seen[]> {
    const { store } = this.deps
    const names = (o: MonitorOccurrence) =>
      monitorEventNames(o.event, { name: '', ...o.facts } as MonitorFacts)
    const open = occurrences.filter((o) => o.monitorId === undefined)
    const events = open.flatMap(names)
    const relationships = await store.events.hasSubscriptionOn('relationship', events)
    const mine = await store.events.hasSubscriptionOn('mine', events)
    const sessionIds = [...new Set(occurrences.flatMap((o) => (o.sessionId ? [o.sessionId] : [])))]
    const sessions = new Map(
      (sessionIds.length ? await this.deps.sessionsByIds(sessionIds) : []).map((s) => [
        s.sessionId,
        s,
      ]),
    )
    const parents = new Map<IssueId, readonly string[]>()
    const out: Seen[] = []
    for (const occurrence of occurrences) {
      const session = occurrence.sessionId && sessions.get(occurrence.sessionId)
      // A session's events are private to its owner. With no known owner they are told to nobody.
      if (occurrence.sessionId && !(session && session.ownerUserId)) continue
      const issueId = occurrence.issueId ?? session?.issueId
      if (relationships && issueId && !parents.has(issueId))
        // A task whose parents cannot be read matches no relationship; it holds up nothing else.
        parents.set(issueId, await this.deps.ancestorIds(issueId).catch(() => []))
      const owner = occurrence.sessionId
        ? session?.ownerUserId
        : occurrence.issueId && mine
          ? (await this.deps.issue(occurrence.issueId))?.ownerUserId
          : occurrence.ownerUserId
      out.push({
        occurrence,
        names: names(occurrence),
        facts: {
          name: '',
          ...(session ? { agent: session.agentKind } : {}),
          ...occurrence.facts,
        } as MonitorFacts,
        session: session || undefined,
        issueId,
        ancestors: (issueId && parents.get(issueId)) ?? [],
        ownerUserId: owner,
      })
    }
    return out
  }

  /** Every monitor that may match one of them, read by index: a superset, decided by `asksFor`. */
  private async candidates(seen: readonly Seen[]): Promise<Subscription[]> {
    const { events } = this.deps.store
    const named = seen.flatMap(({ occurrence }) => occurrence.monitorId ?? [])
    const open = seen.filter(({ occurrence }) => occurrence.monitorId === undefined)
    const found = new Map<string, Subscription>()
    for (const sub of named.length ? await events.subscriptionsByIds(named) : [])
      if (sub.enabled) found.set(sub.id, sub)
    const matching = open.length
      ? await events.listMatchingSubscriptions({
          events: open.flatMap((one) => one.names),
          sources: open.flatMap((one) => [
            ...(one.occurrence.sessionId ? [one.occurrence.sessionId] : []),
            ...(one.issueId ? [one.issueId] : []),
            ...(one.ownerUserId ? [one.ownerUserId] : []),
            ...(one.occurrence.places ?? []),
          ]),
          anchorIssueIds: open.flatMap((one) => one.ancestors),
        })
      : []
    for (const sub of matching) found.set(sub.id, sub)
    return [...found.values()]
  }

  /** The sessions that are subscribers themselves. */
  private async subscriberSessions(
    monitors: readonly Subscription[],
    seen: readonly Seen[],
  ): Promise<ReadonlyMap<string, SessionFacts>> {
    const known = new Map<string, SessionFacts>(
      seen.flatMap(({ session }) => (session ? [[session.sessionId, session]] : [])),
    )
    const missing = new Set(
      monitors.flatMap((m) =>
        m.subscriberKind === 'session' && !known.has(m.subscriberId)
          ? [asSessionId(m.subscriberId)]
          : [],
      ),
    )
    for (const s of missing.size ? await this.deps.sessionsByIds([...missing]) : [])
      known.set(s.sessionId, s)
    return known
  }

  private async textOf(one: Seen): Promise<string> {
    const { occurrence, session } = one
    let name = one.facts.name
    if (occurrence.sessionId) {
      const title = monitorLine(session?.name || session?.title || '', 80)
      name = `Session ${title ? `"${title}" ` : ''}(${occurrence.sessionId})`
    } else if (occurrence.issueId) {
      const issue = await this.deps.issue(occurrence.issueId)
      name = issue
        ? `${await this.deps.issueRef(issue)} "${monitorLine(issue.title, 80)}"`
        : `Task ${occurrence.issueId}`
    }
    const entry = monitorEventOf(occurrence.event)!.entry
    return monitorLine(entry.text({ ...one.facts, name }), 300)
  }

  private async save(
    wanted: readonly { monitor: Subscription; one: Seen; text: string }[],
    now: number,
  ): Promise<void> {
    const { store } = this.deps
    const iso = (ms: number) => new Date(ms).toISOString()
    await store.transact(async () => {
      const windows = await store.monitorNotices.windows(wanted.map((w) => w.monitor.subscriberId))
      const counts = await store.monitorNotices.countsSince(
        wanted.map((w) => w.monitor.id),
        iso(now - HOUR_MS),
      )
      const due = new Map<string, number>()
      for (const { monitor, one, text } of wanted) {
        const waiting = windows.get(monitor.id)
        // A `once` monitor has said its one thing: it ends when that is sent.
        if (monitor.once && waiting !== undefined) continue
        const recent = counts.get(monitor.id) ?? 0
        const hourly = recent >= MONITOR_HOURLY_NOTICES
        const own = now + (monitor.groupMs ?? MONITOR_GROUP_MS)
        // The first waiting notice opened the window; later ones go out with it.
        const dueAt =
          waiting ?? iso(hourly ? Math.max(own, (Math.floor(now / HOUR_MS) + 1) * HOUR_MS) : own)
        const notice: NewMonitorNotice = {
          monitorId: monitor.id,
          occurrence: one.occurrence.key,
          subscriberKind: monitor.subscriberKind,
          subscriberId: monitor.subscriberId,
          event: monitor.event,
          text,
          privateToUserId: one.session?.ownerUserId ?? null,
          sessionId: one.occurrence.sessionId ?? null,
          issueId: one.issueId ?? null,
          causedBySessionId: one.occurrence.causedBySessionId ?? null,
          at: one.occurrence.at,
          createdAt: iso(now),
          dueAt,
          hourly,
        }
        if (!(await store.monitorNotices.add(notice))) continue
        windows.set(monitor.id, dueAt)
        counts.set(monitor.id, recent + 1)
        const key = deliveryKey(monitor)
        due.set(key, Math.min(due.get(key) ?? Number.POSITIVE_INFINITY, Date.parse(dueAt)))
      }
      for (const [key, at] of due)
        await scheduleJob(store.database, MONITOR_DELIVERY_JOB, {
          workspaceId: store.workspaceId,
          key,
          payload: undefined,
          due: { at },
        })
    })
  }
}

/** Whether this monitor asked for this occurrence, and its subscriber can hear it. */
function asksFor(
  monitor: Subscription,
  one: Seen,
  sessions: ReadonlyMap<string, SessionFacts>,
): boolean {
  const { occurrence } = one
  if (occurrence.monitorId !== undefined && occurrence.monitorId !== monitor.id) return false
  if (!monitorMatches(monitor, { event: occurrence.event, facts: one.facts })) return false
  let anchor: IssueId | undefined
  if (monitor.subscriberKind === 'session') {
    // Not what it did itself, nor its own turns: a notice would start a turn, which would end.
    if (monitor.subscriberId === occurrence.causedBySessionId) return false
    if (monitor.subscriberId === occurrence.sessionId) return false
    const session = sessions.get(monitor.subscriberId)
    if (!session || !canBeTold(session)) return false
    anchor = session.issueId
  } else {
    anchor = asIssueId(monitor.subscriberId)
  }
  if (occurrence.monitorId !== undefined) return true
  switch (monitor.sourceKind) {
    case 'session':
      return monitor.sourceRef === occurrence.sessionId
    case 'issue':
      return monitor.sourceRef === one.issueId
    case 'mine':
      return monitor.sourceRef === one.ownerUserId
    case 'repo':
    case 'machine':
    case 'plan':
      return occurrence.places?.includes(monitor.sourceRef) === true
    case 'relationship':
      if (anchor === undefined) return false
      if (monitor.sourceRef === 'my-children') return one.ancestors[0] === anchor
      return monitor.sourceRef === 'my-subtree' && one.ancestors.includes(anchor)
    case 'none':
      return false
  }
}
