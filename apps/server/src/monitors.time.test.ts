/** TIMERS AND STUCK WORK (POD-158): the clock of a monitor, run by hand at a time of the test's own. */
import {
  type AgentState,
  asIssueId,
  asUserId,
  firstAdminMemberId,
  type SessionId,
  type UserId,
} from '@podium/model'
import { CAP_MACHINE_COMMANDS_V1 } from '@podium/protocol/daemon'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionRegistry } from './live/relay'
import { jobKinds } from './modules/jobs/kinds'
import { deliverDue } from './modules/monitors/delivery'
import { MonitorEngine } from './modules/monitors/engine'
import { MONITOR_CLOCK_JOB } from './modules/monitors/sources/time'
import type { SessionRow, Subscription } from './store'
import { saveAgentState } from './test-support/agent-state-body'
import { attachHostDaemon } from './test-support/host-daemon'
import { runJobNow } from './test-support/jobs'
import { addMember } from './test-support/member-machine-fixture'
import { openTestStore } from './test-support/open-test-store'
import { seedSessionRow } from './test-support/session-row-seed'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const MINUTE = 60_000

/** A session's row, and what its agent does. The row's final activity stands for its last one. */
type SeededSession = Partial<SessionRow> & { readonly agentState?: AgentState }

async function fixture() {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  await attachHostDaemon(reg, () => undefined, { repos: ['/r'], caps: [CAP_MACHINE_COMMANDS_V1] })
  await store.repos.addRepo('/r', store.hostMachine!.id)
  const me = firstAdminMemberId()
  const writer = reg.services.away.writer
  let clock = Date.now()
  const delivery = { ...reg.services.monitors.delivery, now: () => clock }
  const engine = new MonitorEngine({
    ...delivery,
    ancestorIds: async (id) => await reg.services.issues.hierarchy.ancestorIds(id),
    issueRef: async (issue) => await reg.services.issues.reports.niceRef(issue),
  })
  const services = { ...reg.services, monitors: { engine, delivery } }

  let made = 0
  /** A session row as a machine left it. */
  const session = async (over: SeededSession = {}): Promise<SessionId> => {
    const id = `sess_t${++made}` as SessionId
    const { agentState, ...row } = over
    const at = new Date(clock).toISOString()
    await writer.commit({
      write: async (scope) =>
        await seedSessionRow(store, scope, {
          id,
          ownerUserId: me,
          agentKind: 'claude-code',
          cwd: '/r',
          title: id,
          originKind: 'spawn',
          status: 'live',
          durableLabel: id,
          createdAt: at,
          finalActivityAt: at,
          archived: false,
          machineId: store.hostMachine!.id,
          ...row,
        } as SessionRow),
    })
    if (agentState) await saveAgentState(store, id, agentState)
    return id
  }
  const set = async (id: SessionId, { agentState, ...patch }: SeededSession) => {
    const row = await store.sessions.getSession(id)
    await writer.commit({
      write: async (scope) => await seedSessionRow(store, scope, { ...row!, ...patch }),
    })
    if (agentState) await saveAgentState(store, id, agentState)
  }
  const phase = (kind: AgentState['state'], turnStartedAt = clock): SeededSession => ({
    finalActivityAt: new Date(clock).toISOString(),
    agentState: {
      state: kind,
      since: new Date(clock).toISOString(),
      turnStartedAt: new Date(turnStartedAt).toISOString(),
    },
  })
  const clockOf = async (monitor: Subscription) =>
    await store.database.jobs.get(store.workspaceId, MONITOR_CLOCK_JOB.kind, monitor.id)

  return {
    store,
    me,
    services,
    session,
    set,
    phase,
    clockOf,
    task: async (title: string, over: object = {}) =>
      await services.issues.crud.create(writer, {
        repoPath: '/r',
        title,
        startNow: false,
        ownerUserId: me,
        ...over,
      } as never),
    monitor: async (subscriberId: string, over: Partial<Subscription>) =>
      await services.issues.attention.subscriptionAdd(writer, {
        subscriberKind: 'session',
        subscriberId,
        event: 'session.quiet',
        sourceKind: 'mine',
        sourceRef: me,
        groupMs: 0,
        ...over,
      }),
    enable: async (monitor: Subscription, on: boolean) =>
      await services.issues.attention.subscriptionSetEnabled(writer, monitor.id, on),
    remove: async (monitor: Subscription) =>
      await services.issues.attention.subscriptionRemove(writer, monitor.id),
    pass: (ms: number) => {
      clock += ms
    },
    now: () => clock,
    look: async (monitor: Subscription) =>
      await runJobNow(store.database, jobKinds, {
        kind: MONITOR_CLOCK_JOB.kind,
        workspace: store.workspaceId,
        key: monitor.id,
        services: async () => services,
      }),
    deliver: async (subscriberId: string) =>
      await writer.commit({
        write: async () => {
          await deliverDue(delivery, { subscriberKind: 'session', subscriberId }, 200)
        },
      }),
    told: async (monitor: Subscription) =>
      (await store.monitorNotices.recent(monitor.id, 50)).map((n) => n.text),
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>
const TIMER = { sourceKind: 'none', sourceRef: '' } as const

describe('timers', () => {
  it('tells of one time once, and is removed when that is sent', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const at = f.now() + 30 * MINUTE
    const timer = await f.monitor(watcher, {
      ...TIMER,
      event: 'timer.at',
      filter: { at: new Date(at).toISOString() },
    })
    expect((await f.clockOf(timer))?.dueAt).toBe(at)
    await f.look(timer)
    expect(await f.told(timer)).toEqual([])
    expect((await f.clockOf(timer))?.dueAt).toBe(at)
    f.pass(31 * MINUTE)
    await f.look(timer)
    await f.look(timer)
    expect(await f.told(timer)).toHaveLength(1)
    await f.deliver(watcher)
    await f.look(timer)
    expect(await f.store.events.getSubscription(timer.id)).toBeUndefined()
    expect(await f.clockOf(timer)).toBeUndefined()
    const mail = await f.store.messages.listMessagesFor({ kind: 'session', id: watcher })
    expect(mail.map((m) => m.body).join()).toContain('is due')
  })

  it('beats once per span on the time it was added, and once for beats that were missed', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const timer = await f.monitor(watcher, {
      ...TIMER,
      event: 'timer.every',
      filter: { every: '10m' },
    })
    const start = Date.parse(timer.createdAt)
    expect((await f.clockOf(timer))?.dueAt).toBe(start + 10 * MINUTE)
    await f.look(timer)
    expect(await f.told(timer)).toEqual([])
    f.pass(11 * MINUTE)
    await f.look(timer)
    await f.look(timer)
    expect(await f.told(timer)).toHaveLength(1)
    expect((await f.clockOf(timer))?.dueAt).toBe(start + 20 * MINUTE)
    // The server was down for five beats.
    f.pass(50 * MINUTE)
    await f.look(timer)
    expect(await f.told(timer)).toHaveLength(2)
    expect((await f.clockOf(timer))?.dueAt).toBe(start + 70 * MINUTE)
  })

  it('ends an agent’s waking timer at its end, with one last notice', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const start = f.now()
    const timer = await f.monitor(watcher, {
      ...TIMER,
      event: 'timer.every',
      filter: { every: '10m' },
      wake: true,
      createdBySessionId: watcher,
      expiresAt: new Date(start + 15 * MINUTE).toISOString(),
    })
    f.pass(11 * MINUTE)
    await f.look(timer)
    expect(await f.told(timer)).toHaveLength(1)
    // The end comes before the next beat.
    expect((await f.clockOf(timer))?.dueAt).toBe(start + 15 * MINUTE)
    await f.deliver(watcher)
    f.pass(5 * MINUTE)
    // The job that sends comes first: the monitor waits for its last word.
    await f.deliver(watcher)
    expect(await f.store.events.getSubscription(timer.id)).toBeDefined()
    await f.look(timer)
    await f.deliver(watcher)
    expect(await f.store.events.getSubscription(timer.id)).toBeUndefined()
    expect(await f.clockOf(timer)).toBeUndefined()
    const mail = await f.store.messages.listMessagesFor({ kind: 'session', id: watcher })
    const last = mail.filter((m) => m.body.includes('has ended'))
    expect(last).toHaveLength(1)
    expect(last[0]).toMatchObject({ lifecycle: 'wake' })
    expect(last[0]?.body).toContain('podium monitor add timer.every --every 10m --wake')
  })

  it('ends it with the agent’s task, and does not wake the agent for that', async () => {
    const f = await fixture()
    const task = await f.task('Mine')
    const watcher = await f.session({ issueId: asIssueId(task.id) })
    const over = {
      ...TIMER,
      event: 'timer.every',
      filter: { every: '10m' },
      wake: true,
      expiresAt: new Date(f.now() + 600 * MINUTE).toISOString(),
    }
    const timer = await f.monitor(watcher, { ...over, createdBySessionId: watcher })
    const persons = await f.monitor(watcher, over)
    await f.services.issues.crud.close(f.services.away.writer, task.id)
    f.pass(11 * MINUTE)
    // Closing stopped the session: nobody is there to tell.
    await f.look(timer)
    expect(await f.told(timer)).toEqual([])
    await f.set(watcher, { status: 'live' })
    const { timeSource } = await import('./modules/monitors/sources/time')
    for (const one of [timer, persons]) {
      await timeSource.started?.(f.store, one)
      await f.look(one)
    }
    expect(await f.told(timer)).toEqual([expect.stringContaining('your task is finished')])
    // A person's own keeps its rule.
    expect(await f.told(persons)).toEqual([expect.stringContaining('is due')])
    expect(await f.clockOf(timer)).toBeUndefined()
    await f.remove(persons)
    await f.deliver(watcher)
    expect(await f.store.events.getSubscription(timer.id)).toBeUndefined()
    const mail = await f.store.messages.listMessagesFor({ kind: 'session', id: watcher })
    expect(mail.map((m) => m.lifecycle)).toEqual(['wait'])
  })

  it('gives one from before the rule its end when it is resumed', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const old = { ...TIMER, event: 'timer.every', filter: { every: '10m' }, wake: true }
    const timer = await f.monitor(watcher, { ...old, createdBySessionId: watcher })
    const persons = await f.monitor(watcher, old)
    expect(timer.expiresAt).toBeUndefined()
    for (const one of [timer, persons]) {
      await f.enable(one, false)
      await f.enable(one, true)
    }
    const end = (await f.store.events.getSubscription(timer.id))?.expiresAt
    expect(Date.parse(end ?? '') - Date.now()).toBeGreaterThan(23 * 60 * MINUTE)
    expect(Date.parse(end ?? '') - Date.now()).toBeLessThanOrEqual(24 * 60 * MINUTE)
    expect((await f.store.events.getSubscription(persons.id))?.expiresAt).toBeUndefined()
  })

  it('does not tell later of a time that passed while its session was away', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const past = new Date(Date.now() - 60 * MINUTE).toISOString()
    const timer = await f.monitor(watcher, { ...TIMER, event: 'timer.at', filter: { at: past } })
    // It had passed when it was added: due at once.
    expect(await f.clockOf(timer)).toBeDefined()
    await f.store.database.jobs.cancel(f.store.workspaceId, MONITOR_CLOCK_JOB.kind, timer.id)
    const { timeSource } = await import('./modules/monitors/sources/time')
    const hourAgo = new Date(Date.now() - 120 * MINUTE).toISOString()
    await timeSource.started?.(f.store, { ...timer, createdAt: hourAgo })
    expect(await f.clockOf(timer)).toBeUndefined()
  })
})

describe('stuck work', () => {
  it('tells of each silence of a working agent once, and looks when one can be due', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const worker = await f.session(f.phase('working'))
    await f.session(f.phase('idle'))
    const quiet = await f.monitor(watcher, {})
    await f.look(quiet)
    expect((await f.clockOf(quiet))?.dueAt).toBe(f.now() + 20 * MINUTE)
    f.pass(21 * MINUTE)
    await f.look(quiet)
    await f.look(quiet)
    expect(await f.told(quiet)).toEqual([
      expect.stringContaining(`(${worker}) is working but has shown no activity for 21m`),
    ])
    await f.set(worker, { finalActivityAt: new Date(f.now()).toISOString() })
    await f.look(quiet)
    expect(await f.told(quiet)).toHaveLength(1)
    f.pass(20 * MINUTE)
    await f.look(quiet)
    expect(await f.told(quiet)).toHaveLength(2)
  })

  it('tells of a long turn once per turn, not of a wait for a person', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const worker = await f.session(f.phase('working'))
    const start = f.now()
    const long = await f.monitor(watcher, { event: 'session.long_turn', filter: { for: '30m' } })
    f.pass(45 * MINUTE)
    await f.set(worker, f.phase('blocked', start))
    await f.look(long)
    expect(await f.told(long)).toEqual([])
    await f.set(worker, f.phase('working', start))
    await f.look(long)
    f.pass(45 * MINUTE)
    await f.look(long)
    expect(await f.told(long)).toEqual([expect.stringContaining('in one turn for 45m')])
    await f.set(worker, f.phase('working'))
    await f.look(long)
    expect(await f.told(long)).toHaveLength(1)
    f.pass(30 * MINUTE)
    await f.look(long)
    expect(await f.told(long)).toHaveLength(2)
  })

  it('counts from the last commit, and leaves out a shared checkout', async () => {
    const f = await fixture()
    const [own, shared] = [await f.task('Own'), await f.task('Shared')]
    const row = await f.store.issues.getIssue(own.id)
    await f.services.away.writer.commit({
      write: async (scope) =>
        await f.store.issues.upsertIssue(scope, { ...row!, worktreePath: '/r/.worktrees/own' }),
    })
    const watcher = await f.session()
    const worker = await f.session({ ...f.phase('working'), issueId: asIssueId(own.id) })
    await f.session({ ...f.phase('working'), issueId: asIssueId(shared.id) })
    const none = await f.monitor(watcher, { event: 'session.no_commit' })
    f.pass(50 * MINUTE)
    const commit = async () =>
      await f.services.away.writer.commit({
        write: async (scope) =>
          void (await f.store.issues.gitStates.set(scope, own.id, {
            updatedAt: new Date(f.now()).toISOString(),
            branch: 'own',
            shared: false,
            dirtyFiles: 0,
            lastCommitAt: new Date(f.now()).toISOString(),
          })),
      })
    await commit()
    f.pass(20 * MINUTE)
    await f.look(none)
    expect(await f.told(none)).toEqual([])
    f.pass(41 * MINUTE)
    await f.look(none)
    await f.look(none)
    expect(await f.told(none)).toEqual([
      expect.stringContaining(`(${worker}) has worked for 1h 1m without a commit`),
    ])
  })

  it('says nothing of an agent whose machine is away', async () => {
    const f = await fixture()
    const watcher = await f.session()
    await f.session(f.phase('working'))
    const quiet = await f.monitor(watcher, {})
    f.pass(30 * MINUTE)
    const { machines } = f.services
    f.services.machines = Object.assign(Object.create(machines), {
      connectedSet: async () => new Set(),
    })
    await f.look(quiet)
    expect(await f.told(quiet)).toEqual([])
  })
})

describe('work.idle', () => {
  const idle = (f: Fixture, watcher: SessionId, over: Partial<Subscription> = {}) =>
    f.monitor(watcher, { event: 'work.idle', ...over })

  it('tells once each time nobody works any more, and does not count the one it tells', async () => {
    const f = await fixture()
    const watcher = await f.session(f.phase('working'))
    const worker = await f.session(f.phase('working'))
    const monitor = await idle(f, watcher)
    await f.look(monitor)
    expect(await f.clockOf(monitor)).toMatchObject({ dueAt: f.now() + MINUTE, payloadJson: null })
    await f.set(worker, f.phase('idle'))
    await f.look(monitor)
    expect(await f.told(monitor)).toEqual([])
    expect((await f.clockOf(monitor))?.dueAt).toBe(f.now() + 2 * MINUTE)
    f.pass(2 * MINUTE)
    for (let i = 0; i < 3; i++) {
      await f.look(monitor)
      f.pass(MINUTE)
    }
    expect(await f.told(monitor)).toEqual(['All your work: 0 working, fewer than 1'])
    // Added or resumed again while its clock runs: it keeps what it told.
    const { timeSource } = await import('./modules/monitors/sources/time')
    await timeSource.started?.(f.store, monitor)
    await f.look(monitor)
    expect(await f.told(monitor)).toHaveLength(1)
    // A short turn between two looks is work: what follows it is a new pause.
    await f.set(worker, f.phase('idle'))
    f.pass(MINUTE)
    await f.look(monitor)
    f.pass(2 * MINUTE)
    await f.look(monitor)
    expect(await f.told(monitor)).toHaveLength(2)
  })

  it('counts only what its source names, up to the number it was given', async () => {
    const f = await fixture()
    const epic = await f.task('Epic')
    const child = await f.task('Child', { parentId: epic.id })
    const leaf = await f.task('Leaf', { parentId: child.id })
    const watcher = await f.session({ issueId: asIssueId(epic.id) })
    const on = (issueId: string) =>
      f.session({ ...f.phase('working'), issueId: asIssueId(issueId) })
    await on(epic.id)
    await on(leaf.id)
    const relationship = (sourceRef: string, below: string) =>
      idle(f, watcher, { sourceKind: 'relationship', sourceRef, filter: { below } })
    const monitors = [
      await relationship('my-subtree', '1'),
      await relationship('my-subtree', '2'),
      await relationship('my-children', '1'),
      await idle(f, watcher, { sourceKind: 'issue', sourceRef: child.id }),
      await idle(f, watcher, { filter: { below: '2' } }),
    ]
    for (const m of monitors) await f.look(m)
    f.pass(2 * MINUTE)
    for (const m of monitors) await f.look(m)
    const told = await Promise.all(monitors.map((m) => f.told(m)))
    expect(told.map((t) => t.length)).toEqual([0, 1, 1, 1, 0])
    expect(told[1]).toEqual(['The tasks under yours: 1 working, fewer than 2'])
    expect(told[3]?.[0]).toContain('"Child": 0 working')
  })
})

describe('a clock that is not wanted any more', () => {
  it('ends when its monitor is paused, over or removed, and starts again when it is resumed', async () => {
    const f = await fixture()
    const watcher = await f.session()
    await f.session(f.phase('working'))
    const expiresAt = new Date(f.now() + 30 * MINUTE).toISOString()
    const [paused, over, removed, exited] = [
      await f.monitor(watcher, {}),
      await f.monitor(watcher, { expiresAt }),
      await f.monitor(watcher, {}),
      await f.monitor(await f.session({ status: 'exited' }), {}),
    ]
    await f.enable(paused, false)
    await f.remove(removed)
    f.pass(40 * MINUTE)
    for (const m of [paused, over, removed, exited]) {
      await f.look(m)
      expect(await f.told(m)).toEqual([])
      expect(await f.clockOf(m)).toBeUndefined()
    }
    await f.enable(paused, true)
    await f.look(paused)
    expect(await f.told(paused)).toHaveLength(1)
  })
})

describe('another member', () => {
  it('is told nothing of my agents, and does not count them', async () => {
    const f = await fixture()
    const other = asUserId('usr_other')
    await addMember(f.store, other, 'member')
    const shared = await f.task('Shared')
    const issueId = asIssueId(shared.id)
    const mine = await f.session({ ...f.phase('working'), issueId })
    const theirs = await f.session({ ownerUserId: other as UserId })
    const watching = [
      await f.monitor(theirs, { sourceKind: 'issue', sourceRef: issueId }),
      await f.monitor(theirs, { sourceKind: 'session', sourceRef: mine }),
      // My work, as if they could name it.
      await f.monitor(theirs, {}),
      await f.monitor(theirs, { event: 'work.idle' }),
    ]
    const idle = await f.monitor(theirs, {
      event: 'work.idle',
      sourceKind: 'issue',
      sourceRef: issueId,
    })
    for (const m of [...watching, idle]) await f.look(m)
    f.pass(25 * MINUTE)
    await f.set(mine, f.phase('working', f.now() - 25 * MINUTE))
    f.pass(21 * MINUTE)
    for (const m of [...watching, idle]) await f.look(m)
    for (const m of watching) expect(await f.told(m)).toEqual([])
    // Of the shared task they hear only of their own agents: none works.
    expect((await f.told(idle))[0]).toContain('0 working')
  })
})
