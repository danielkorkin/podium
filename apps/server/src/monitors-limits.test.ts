/**
 * MONITORS OF PLANS AND MACHINES (POD-160) on real rows: each monitor's job run by hand, by a clock
 * the test moves, against a server with a fake daemon. Accounts are obviously fake.
 */
import {
  asMachineId,
  asUserId,
  type CredentialId,
  firstAdminMemberId,
  type SessionId,
  type UserId,
} from '@podium/model'
import { CAP_MACHINE_QUERIES_V1, CAP_SESSION_ACCESS, homeIdFor } from '@podium/protocol'
import { CAP_MACHINE_COMMANDS_V1, type ControlMessage } from '@podium/protocol/daemon'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, describe, expect, it } from 'vitest'
import type { ApiServices } from './api-services'
import { SessionRegistry } from './live/relay'
import { createJobKinds } from './modules/jobs/kinds'
import { ownSourceRef } from './modules/monitors/add'
import { deliverDue } from './modules/monitors/delivery'
import { MonitorEngine } from './modules/monitors/engine'
import { loginRef } from './modules/monitors/login-ref'
import {
  applyLooks,
  LIMITS_JOB,
  limitsSource,
  MACHINE_LEVELS_JOB,
} from './modules/monitors/sources/limits'
import { defineLimitsJob, defineMachineLevelsJob } from './modules/monitors/sources/limits-job'
import type { Subscription } from './store'
import { fixtureInventory, reportInventoryToServer } from './test-support/daemon-inventory'
import { attachHostDaemon } from './test-support/host-daemon'
import { runJobNow } from './test-support/jobs'
import { reportToServer } from './test-support/machine-reports'
import { addMachine, addMember } from './test-support/member-machine-fixture'
import { openTestStore } from './test-support/open-test-store'
import { seedSessionRow } from './test-support/session-row-seed'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const OTHER = asUserId('usr_other')
const PLAN = 'cred_00000000-0000-4000-8000-00000000c1ad' as CredentialId
const GB = 1024 ** 3

async function fixture() {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  const me = await firstAdminMemberId(store)
  const { services } = reg
  const writer = services.away.writer
  const machineId = store.hostMachine!.id
  /** What the machine says of itself; `silent`: it refuses to say. */
  const level: { disk: number; memory: number; silent: boolean; asked: number } = {
    disk: 10,
    memory: 10,
    silent: false,
    asked: 0,
  }
  const answer = (message: ControlMessage) => {
    if (message.type !== 'machineQuery') return
    const reply = (body: unknown) =>
      void reg.gateway.routeDaemonFrame(machineId, {
        type: 'machineQueryAnswer',
        id: message.id,
        ...(body === undefined
          ? { ok: false, reason: 'failed', message: 'no' }
          : { ok: true, answer: body }),
      } as never)
    if (message.kind === 'git.read') reply({ ok: true, output: '' })
    if (message.kind !== 'host.memory-breakdown') return
    level.asked += 1
    if (level.silent) return reply(undefined)
    reply({
      hostname: 'podium-host',
      sampledAt: new Date().toISOString(),
      supported: true,
      memory: {
        totalBytes: 100 * GB,
        availableBytes: (100 - level.memory) * GB,
        swapTotalBytes: 0,
        swapFreeBytes: 0,
      },
      disk: {
        path: '/',
        totalBytes: 100 * GB,
        usedBytes: level.disk * GB,
        availableBytes: (100 - level.disk) * GB,
      },
      agents: [],
      projects: [],
      otherBytes: 0,
    })
  }
  await attachHostDaemon(reg, answer, {
    repos: ['/r'],
    caps: [CAP_SESSION_ACCESS, CAP_MACHINE_COMMANDS_V1, CAP_MACHINE_QUERIES_V1],
  })
  await addMember(store, OTHER, 'member')

  let clock = Date.now()
  const delivery = { ...services.monitors.delivery, now: () => clock }
  const engine = new MonitorEngine({
    ...delivery,
    ancestorIds: async () => [],
    issueRef: async (issue) => await services.issues.reports.niceRef(issue),
  })
  const inTest = { ...services, monitors: { engine, delivery } } as ApiServices
  const kinds = createJobKinds()
  defineLimitsJob(kinds)
  defineMachineLevelsJob(kinds)
  const run = async (kind: string, key: string) =>
    await runJobNow(store.database, kinds, {
      kind,
      workspace: store.workspaceId,
      key,
      services: async () => inTest,
    })
  const job = async (id: string) =>
    await store.database.jobs.get(store.workspaceId, LIMITS_JOB.kind, id)

  const session = async (owner: UserId = me, over: object = {}): Promise<SessionId> => {
    const { sessionId } = await reg.live.sessions.createSession({
      agentKind: 'claude-code',
      cwd: '/r',
      ownerUserId: me,
    })
    if (owner === me && Object.keys(over).length === 0) return sessionId
    const row = (await store.sessions.getSession(sessionId))!
    const id = `${sessionId}-copy` as SessionId
    await seedSessionRow(store, fixtureWriteScope(), { ...row, id, ownerUserId: owner, ...over })
    return id
  }

  return {
    store,
    reg,
    me,
    machineId,
    level,
    session,
    job,
    reads: delivery,
    attention: services.issues.attention,
    writer,
    pass: (ms: number) => {
      clock += ms
    },
    now: () => clock,
    monitor: async (subscriberId: string, event: string, over: Partial<Subscription> = {}) =>
      await services.issues.attention.subscriptionAdd(writer, {
        subscriberKind: 'session',
        subscriberId,
        event,
        sourceKind: 'mine',
        sourceRef: me,
        groupMs: 0,
        ...over,
      }),
    /** One look of the monitor, with the question to the machine that it asks for. */
    look: async (sub: Subscription) => {
      await run(LIMITS_JOB.kind, sub.id)
      const asked = await store.database.jobs.get(
        store.workspaceId,
        MACHINE_LEVELS_JOB.kind,
        machineId,
      )
      if (asked?.payloadJson !== null || asked === undefined) return
      await run(MACHINE_LEVELS_JOB.kind, machineId)
      await run(LIMITS_JOB.kind, sub.id)
    },
    told: async (sub: Subscription) =>
      (await store.monitorNotices.recent(sub.id, 50)).map((n) => n.text).reverse(),
    deliver: async (subscriberId: string) =>
      await writer.commit({
        write: async () => {
          await deliverDue(delivery, { subscriberKind: 'session', subscriberId }, 200)
        },
      }),
    mail: async (id: string) =>
      (await store.messages.listMessagesFor({ kind: 'session', id })).filter(
        (m) => m.fromName === 'monitor',
      ),
    link: async (up: boolean) => {
      const { machineLinks } = store
      const row = await machineLinks.of(machineId)
      if (!up && row) await machineLinks.release(machineId, row.holder)
      if (up) await machineLinks.hold(machineId, 'test-holder', 'test-address', clock)
    },
    quota: async (usedPercent: number, over: { resetsAt?: number; homeId?: string } = {}) =>
      await reportToServer(reg, machineId, 'machineQuota', {
        agents: [
          {
            agent: 'claude-code',
            status: 'ok',
            ...(over.homeId ? { homeId: over.homeId } : {}),
            windows: [
              {
                key: 'five_hour',
                label: '5-hour',
                usedPercent,
                resetsAt: new Date(over.resetsAt ?? clock + 2 * HOUR).toISOString(),
                windowMinutes: 300,
              },
            ],
            fetchedAt: new Date(clock).toISOString(),
          },
        ],
        sampledAt: new Date(clock).toISOString(),
      }),
    custodian: async (id: UserId) =>
      await writer.commit({
        write: async () => await store.machines.setMachineOwner(machineId, id),
      }),
  }
}

describe('plan monitors', () => {
  it('tells once in each window that a plan is near its limit', async () => {
    const f = await fixture()
    const sub = await f.monitor(await f.session(), 'plan.near')
    const resetsAt = f.now() + 2 * HOUR
    await f.quota(79, { resetsAt })
    await f.look(sub)
    expect(await f.told(sub)).toEqual([])
    for (const used of [82, 91, 82]) {
      f.pass(2 * MINUTE)
      // The provider's reset time moves by seconds.
      await f.quota(used, { resetsAt: resetsAt + used * 100 })
      await f.look(sub)
    }
    expect(await f.told(sub)).toEqual([
      expect.stringMatching(/has used 82% of its 5-hour limit, resets .* UTC/),
    ])
    // The next window.
    f.pass(3 * HOUR)
    await f.quota(3)
    await f.look(sub)
    f.pass(HOUR)
    await f.quota(85)
    await f.look(sub)
    expect(await f.told(sub)).toHaveLength(2)
  })

  it('uses the mark a monitor asked for', async () => {
    const f = await fixture()
    const sub = await f.monitor(await f.session(), 'plan.near', { filter: { percent: '50' } })
    await f.quota(55)
    await f.look(sub)
    expect(await f.told(sub)).toHaveLength(1)
  })

  it('tells once when a plan is used up, and once when it can be used again', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const reached = await f.monitor(watcher, 'plan.reached')
    const reset = await f.monitor(watcher, 'plan.reset')
    const both = async () => {
      await f.look(reached)
      await f.look(reset)
      return [(await f.told(reached)).length, (await f.told(reset)).length]
    }
    await f.quota(40)
    expect(await both()).toEqual([0, 0])
    f.pass(2 * MINUTE)
    const resetsAt = f.now() + HOUR
    await f.quota(100, { resetsAt })
    expect(await both()).toEqual([1, 0])
    // The next look is no later than the reset, and no reading is needed to know of it.
    f.pass(HOUR - MINUTE)
    expect(await both()).toEqual([1, 0])
    expect((await f.job(reset.id))?.dueAt).toBe(resetsAt + MINUTE)
    f.pass(2 * MINUTE)
    expect(await both()).toEqual([1, 1])
    expect(await both()).toEqual([1, 1])
    f.pass(2 * HOUR)
    await f.quota(100)
    expect(await both()).toEqual([2, 1])
  })

  it('knows a limit that a session met on a credential, and names the credential', async () => {
    const f = await fixture()
    await f.store.credentials.insert({
      id: PLAN,
      ownerUserId: f.me,
      label: 'Work plan',
      type: 'anthropic.claude-login',
      identity: { fingerprint: 'fp-plan' },
    })
    const watcher = await f.session(f.me, { credentialId: PLAN })
    const sub = await f.monitor(watcher, 'plan.reached', { sourceKind: 'plan', sourceRef: PLAN })
    await f.look(sub)
    expect(await f.told(sub)).toEqual([])
    await f.store.credentials.setLimitReachedUntil(PLAN, new Date(f.now() + HOUR).toISOString())
    await f.look(sub)
    expect(await f.told(sub)).toEqual([expect.stringContaining('"Work plan" is used up')])
  })

  it("does not tell a person of another member's plan they may use", async () => {
    const f = await fixture()
    await f.store.credentials.insert({
      id: PLAN,
      ownerUserId: f.me,
      label: 'Work plan',
      type: 'anthropic.claude-login',
      identity: { fingerprint: 'fp-plan' },
    })
    await f.store.credentials.setLimitReachedUntil(PLAN, new Date(f.now() + HOUR).toISOString())
    await f.quota(100, { homeId: homeIdFor(PLAN, 'claude-code') })
    const theirs = await f.session(OTHER, { credentialId: PLAN })
    const named = await f.monitor(theirs, 'plan.reached', { sourceKind: 'plan', sourceRef: PLAN })
    const mine = await f.monitor(theirs, 'plan.reached', { sourceRef: OTHER })
    for (const sub of [named, mine]) {
      await f.look(sub)
      expect(await f.told(sub)).toEqual([])
    }
  })
})

describe("a machine's own sign-in", () => {
  const add = async (f: Awaited<ReturnType<typeof fixture>>, id: SessionId) =>
    await ownSourceRef(
      f.reads,
      { kind: 'plan', ref: '' },
      { kind: 'session', id },
      { sessionId: id },
    )

  it('may be watched by its custodian only: of two members on one machine, one', async () => {
    const f = await fixture()
    const [mine, theirs] = [await f.session(), await f.session(OTHER)]
    const ref = loginRef(f.machineId, 'claude-code')
    expect(await add(f, mine)).toEqual({ ok: true, value: ref })
    expect(await add(f, theirs)).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
      message: expect.stringContaining("only the machine's owner"),
    })
    // As rows, past the command's check.
    const plan = { sourceKind: 'plan', sourceRef: ref } as const
    const [own, other] = [
      await f.monitor(mine, 'plan.reached', plan),
      await f.monitor(theirs, 'plan.reached', plan),
    ]
    const all = await f.monitor(theirs, 'plan.reached', { sourceRef: OTHER })
    await f.quota(100)
    for (const sub of [own, other, all]) await f.look(sub)
    expect([await f.told(own), await f.told(other), await f.told(all)]).toEqual([
      [expect.stringContaining('is used up')],
      [],
      [],
    ])
  })

  it('is told no more once the machine has another custodian, a saved notice included', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const sub = await f.monitor(watcher, 'plan.reached', {
      sourceKind: 'plan',
      sourceRef: loginRef(f.machineId, 'claude-code'),
    })
    await f.quota(100)
    await f.look(sub)
    expect(await f.told(sub)).toHaveLength(1)
    await f.custodian(OTHER)
    f.pass(MINUTE)
    await f.deliver(watcher)
    expect(await f.mail(watcher)).toEqual([])
    f.pass(3 * HOUR)
    await f.quota(100)
    await f.look(sub)
    expect(await f.told(sub)).toHaveLength(1)
  })
})

describe('machine monitors', () => {
  it('tells once that a machine went offline and once that it is back, and not of a short gap', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const offline = await f.monitor(watcher, 'machine.offline')
    const online = await f.monitor(watcher, 'machine.online')
    const later = async (ms: number) => {
      f.pass(ms)
      await f.look(offline)
      await f.look(online)
      return [(await f.told(offline)).length, (await f.told(online)).length]
    }
    expect(await later(0)).toEqual([0, 0])
    await f.link(false)
    expect(await later(MINUTE)).toEqual([0, 0])
    await f.link(true)
    expect(await later(MINUTE)).toEqual([0, 0])
    for (const times of [1, 2]) {
      await f.link(false)
      expect(await later(MINUTE)).toEqual([times - 1, times - 1])
      expect(await later(2 * MINUTE)).toEqual([times, times - 1])
      expect(await later(MINUTE)).toEqual([times, times - 1])
      await f.link(true)
      expect(await later(MINUTE)).toEqual([times, times])
      expect(await later(MINUTE)).toEqual([times, times])
    }
    expect((await f.told(online))[0]).toMatch(/^Machine ".*" is online again$/)
  })

  it('does not tell of a machine that was already offline, but does of its return', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const offline = await f.monitor(watcher, 'machine.offline')
    const online = await f.monitor(watcher, 'machine.online')
    await f.link(false)
    for (const _ of [1, 2]) {
      await f.look(offline)
      await f.look(online)
      f.pass(5 * MINUTE)
    }
    await f.link(true)
    await f.look(offline)
    await f.look(online)
    expect([await f.told(offline), await f.told(online)]).toEqual([[], [expect.any(String)]])
  })

  it('tells once that a disk is low, and again only after it was better', async () => {
    const f = await fixture()
    const sub = await f.monitor(await f.session(), 'machine.low', { filter: { what: 'disk' } })
    const at = async (disk: number, over: object = {}) => {
      Object.assign(f.level, { disk, silent: false }, over)
      f.pass(5 * MINUTE)
      await f.look(sub)
      return (await f.told(sub)).length
    }
    // One look is not enough, and memory is not what it asked for.
    expect(await at(95, { memory: 99 })).toBe(0)
    expect(await at(95)).toBe(1)
    expect(await at(88)).toBe(1)
    expect(await at(95)).toBe(1)
    // No answer is no news.
    expect(await at(0, { silent: true })).toBe(1)
    expect(await at(95)).toBe(1)
    expect(await at(60)).toBe(1)
    expect(await at(95)).toBe(1)
    expect(await at(95)).toBe(2)
    expect((await f.told(sub))[0]).toMatch(/is low on disk \(95% used\)$/)
  })

  it('tells of low memory, but not of a Mac, whose reading always looks full', async () => {
    const f = await fixture()
    const sub = await f.monitor(await f.session(), 'machine.low')
    f.level.memory = 97
    const twice = async () => {
      for (const _ of [1, 2]) {
        await f.look(sub)
        f.pass(5 * MINUTE)
      }
      return await f.told(sub)
    }
    const as = async (os: 'darwin' | 'linux') =>
      await reportInventoryToServer(f.reg, f.machineId, fixtureInventory({ os }))
    await as('darwin')
    expect(await twice()).toEqual([])
    await as('linux')
    expect(await twice()).toEqual([expect.stringMatching(/is low on memory \(97% used\)$/)])
  })

  it('takes a machine put to sleep as no news', () => {
    const at = (now: 'on' | 'off' | 'paused', before: object | undefined, time: number) =>
      applyLooks(before as never, new Map([['m', { now }]]), { at: time, graceMs: 2 * MINUTE })
    // A short gap, then asleep for an hour, then on its way back: not offline yet.
    const gap = at('on', {}, 0).state
    const asleep = at('paused', gap, MINUTE).state
    expect(asleep).toEqual({})
    expect(at('on', asleep, HOUR).turns).toEqual([])
    // Offline when it was put to sleep: its return is still told.
    const offline = at('on', gap, 3 * MINUTE)
    expect(offline.turns).toMatchObject([{ what: 'opened' }])
    const kept = at('paused', offline.state, HOUR)
    expect(kept.turns).toEqual([])
    expect(at('off', kept.state, 2 * HOUR).turns).toMatchObject([{ what: 'closed' }])
  })

  it('asks a machine once however many monitors watch it, and not while it is offline', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const subs = [
      await f.monitor(watcher, 'machine.low'),
      await f.monitor(watcher, 'machine.low', { filter: { percent: '50' } }),
      await f.monitor(watcher, 'machine.low', {
        sourceKind: 'machine',
        sourceRef: f.machineId,
      }),
    ]
    for (const times of [1, 2]) {
      for (const sub of subs) await f.look(sub)
      expect(f.level.asked).toBe(times)
      f.pass(5 * MINUTE)
    }
    await f.link(false)
    for (const sub of subs) await f.look(sub)
    expect(f.level.asked).toBe(2)
  })

  it('tells nothing of a machine to a member who may not use it', async () => {
    const f = await fixture()
    await addMachine(f.store, asMachineId('m-theirs'), OTHER)
    const theirs = await f.session(OTHER)
    const subs = [
      await f.monitor(theirs, 'machine.offline', {
        sourceKind: 'machine',
        sourceRef: f.machineId,
      }),
      await f.monitor(theirs, 'machine.low', { sourceKind: 'machine', sourceRef: f.machineId }),
      // Another person's `mine`.
      await f.monitor(theirs, 'machine.offline'),
    ]
    for (const sub of subs) await f.look(sub)
    await f.link(false)
    f.level.disk = 99
    for (const _ of [1, 2, 3]) {
      f.pass(5 * MINUTE)
      for (const sub of subs) await f.look(sub)
    }
    expect(await Promise.all(subs.map(f.told))).toEqual([[], [], []])
    expect(f.level.asked).toBe(0)
  })

  it('tells a member who may use the machine', async () => {
    const f = await fixture()
    await f.reg.live.machines.shareMachine(f.machineId, OTHER, 'use', {
      actor: f.me,
      onBehalfOf: f.me,
    })
    const sub = await f.monitor(await f.session(OTHER), 'machine.offline', {
      sourceKind: 'machine',
      sourceRef: f.machineId,
    })
    await f.look(sub)
    await f.link(false)
    for (const _ of [1, 2]) {
      f.pass(3 * MINUTE)
      await f.look(sub)
    }
    expect(await f.told(sub)).toHaveLength(1)
  })
})

describe('the job of a monitor', () => {
  it('ends when the monitor is paused, has expired or is removed, and does no work', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const [paused, expired, removed] = [
      await f.monitor(watcher, 'machine.low'),
      await f.monitor(watcher, 'machine.low', {
        expiresAt: new Date(f.now() + MINUTE).toISOString(),
      }),
      await f.monitor(watcher, 'machine.low'),
    ]
    for (const sub of [paused, expired, removed]) expect(await f.job(sub.id)).toBeDefined()
    await f.attention.subscriptionSetEnabled(f.writer, paused.id, false)
    await f.attention.subscriptionRemove(f.writer, removed.id)
    f.pass(2 * MINUTE)
    f.level.disk = 99
    for (const sub of [paused, expired, removed]) {
      await f.look(sub)
      expect(await f.job(sub.id)).toBeUndefined()
      expect(await f.told(sub)).toEqual([])
    }
    expect(f.level.asked).toBe(0)
    // Turned on again, it has a job again.
    await f.attention.subscriptionSetEnabled(f.writer, paused.id, true)
    expect(await f.job(paused.id)).toBeDefined()
  })

  it('keeps what it remembers when the source is started again, and starts afresh without a job', async () => {
    const f = await fixture()
    const sub = await f.monitor(await f.session(), 'plan.reached')
    const resetsAt = f.now() + HOUR
    await f.quota(100, { resetsAt })
    await f.look(sub)
    const before = await f.job(sub.id)
    await limitsSource.started?.(f.store, sub)
    expect(await f.job(sub.id)).toEqual(before)
    // Paused and turned on again within the same limit: the same occurrence, told once.
    await f.attention.subscriptionSetEnabled(f.writer, sub.id, false)
    await f.look(sub)
    await f.attention.subscriptionSetEnabled(f.writer, sub.id, true)
    await f.look(sub)
    expect(await f.told(sub)).toHaveLength(1)
  })
})
