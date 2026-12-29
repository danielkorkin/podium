/**
 * MONITORS (POD-155) on real rows: the poll of the event log and the delivery job run by hand
 * against a server with a fake daemon, and the commands through the router an agent uses.
 */
import {
  asIssueId,
  asUserId,
  firstAdminMemberId,
  MONITOR_ACTIVE_MAX,
  MONITOR_GROUP_MS,
  MONITOR_HOURLY_NOTICES,
  type SessionId,
  subscriptionRowIdOf,
} from '@podium/model'
import { CAP_MACHINE_QUERIES_V1, CAP_SESSION_ACCESS } from '@podium/protocol'
import { CAP_MACHINE_COMMANDS_V1, type ControlMessage } from '@podium/protocol/daemon'
import { afterEach, describe, expect, it } from 'vitest'
import type { Capability } from './issue-authz'
import { SessionRegistry } from './live/relay'
import { jobKinds } from './modules/jobs/kinds'
import { type DeliveryResult, deliverDue, NOTICE_KEEP_MS } from './modules/monitors/delivery'
import { MONITOR_DELIVERY_JOB } from './modules/monitors/delivery-job-ref'
import { MonitorEngine } from './modules/monitors/engine'
import { appRouter } from './router'
import { SELF_HOSTED_WORKSPACE_ID } from './self-hosted-workspace'
import type { Subscription } from './store'
import { OPERATOR, permissiveFixturePrincipal } from './test-support/capabilities'
import { attachHostDaemon } from './test-support/host-daemon'
import { runJobNow } from './test-support/jobs'
import { openTestStore } from './test-support/open-test-store'
import { scheduledReactions } from './test-support/reactions'
import { requestPartsOf } from './test-support/request-parts'
import { runStewardPoll } from './test-support/steward-poll'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const MINUTE = 60_000

async function fixture() {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  // A start asks for the folder's branch; unanswered, it waits out the query's timeout.
  const answered = (message: ControlMessage) => {
    if (message.type === 'machineQuery' && message.kind === 'git.read')
      void reg.gateway.routeDaemonFrame(store.hostMachine!.id, {
        type: 'machineQueryAnswer',
        id: message.id,
        ok: true,
        answer: { ok: true, output: '' },
      })
  }
  await attachHostDaemon(reg, answered, {
    repos: ['/r'],
    caps: [CAP_SESSION_ACCESS, CAP_MACHINE_COMMANDS_V1, CAP_MACHINE_QUERIES_V1],
  })
  await store.repos.addRepo('/r', store.hostMachine!.id)
  const me = firstAdminMemberId()
  const { services } = reg
  const settings = await store.settings.getSettings()
  await store.settings.setSettings({ ...settings, steward: { ...settings.steward, enabled: true } })
  // The worker's first poll only moves past what happened before it.
  await runStewardPoll(store, services)
  const writer = services.away.writer

  /** The clock the notices are sent by. */
  let clock = Date.now()
  const pushed: { userId: string; title: string }[] = []
  const deps = {
    ...services.monitors.delivery,
    now: () => clock,
    push: async (userId: string, notice: { title: string }) => {
      pushed.push({ userId, title: notice.title })
    },
  }
  const callerOf = (raw: Capability, overrideScope = false) => {
    const capability = { ...raw, actorUser: me, onBehalfOf: me } as Capability
    return appRouter.createCaller({
      ...requestPartsOf(reg),
      repos: {} as never,
      capability,
      principal: permissiveFixturePrincipal(SELF_HOSTED_WORKSPACE_ID, capability, {
        parentSessionOf: () => undefined,
      }),
      overrideScope,
    })
  }
  const session = async (issueId?: string) =>
    (
      await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/r',
        ownerUserId: me,
        ...(issueId ? { issueId: asIssueId(issueId) } : {}),
      })
    ).sessionId
  const task = async (title: string, parentId?: string) =>
    await services.issues.crud.create(writer, {
      repoPath: '/r',
      title,
      startNow: false,
      ownerUserId: me,
      ...(parentId ? { parentId } : {}),
    } as never)

  return {
    store,
    reg,
    me,
    services,
    writer,
    pushed,
    session,
    task,
    person: callerOf(OPERATOR),
    agent: (sessionId: SessionId, rootId: string, overrideScope = false) =>
      callerOf(
        {
          workspaceId: SELF_HOSTED_WORKSPACE_ID,
          role: 'worker',
          scope: { kind: 'subtree', rootId: asIssueId(rootId) },
          actorSessionId: sessionId,
        } as Capability,
        overrideScope,
      ),
    /** A monitor as its row, past the command's checks. */
    monitor: async (subscriberId: string, over: Partial<Subscription> = {}) =>
      await services.issues.attention.subscriptionAdd(writer, {
        subscriberKind: subscriberId.startsWith('iss') ? 'issue' : 'session',
        subscriberId,
        event: 'session.finished',
        sourceKind: 'mine',
        sourceRef: me,
        groupMs: 0,
        ...over,
      }),
    /** The end of a turn, as the log has it. */
    finish: async (sessionId: SessionId, at = new Date().toISOString()) =>
      await store.events.appendEvent({
        ts: at,
        kind: 'session.phase',
        subject: sessionId,
        payload: { phase: 'idle', verdict: 'done' },
      }),
    poll: async () => await runStewardPoll(store, services),
    /** The monitors' reactions that are due. */
    react: async () => {
      for (const job of await scheduledReactions(store))
        if (job.kind.includes('monitors.'))
          await runJobNow(store.database, jobKinds, {
            kind: job.kind,
            workspace: store.workspaceId,
            key: job.key,
            services: async () => services,
          })
    },
    pass: (ms: number) => {
      clock += ms
    },
    now: () => clock,
    engineAt: () =>
      new MonitorEngine({
        ...services.monitors.delivery,
        ancestorIds: async (id) => await services.issues.hierarchy.ancestorIds(id),
        issueRef: async (issue) => await services.issues.reports.niceRef(issue),
        now: () => clock,
      }),
    deliver: async (subscriberId: string): Promise<DeliveryResult> => {
      const who = {
        subscriberKind: subscriberId.startsWith('iss') ? ('issue' as const) : ('session' as const),
        subscriberId,
      }
      let result: DeliveryResult | undefined
      await writer.commit({
        write: async () => {
          result = await deliverDue(deps, who, 200)
        },
      })
      for (const { userId, notice } of result!.pushes) await deps.push(userId, notice)
      return result!
    },
    mail: async (sessionId: string) =>
      (await store.messages.listMessagesFor({ kind: 'session', id: sessionId })).filter(
        (m) => m.fromName === 'monitor',
      ),
  }
}

describe('monitors: what is told', () => {
  it('tells of a session that finishes twice in a day, twice, and of a replay not again', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    await f.monitor(watcher, { sourceKind: 'session', sourceRef: worker })
    for (const expected of [1, 2]) {
      await f.finish(worker)
      await f.poll()
      f.pass(MINUTE)
      await f.deliver(watcher)
      expect(await f.mail(watcher)).toHaveLength(expected)
    }
    // The poll reads the same rows again after a crash.
    await f.store.events.setStewardState('cursor', '0')
    await f.poll()
    f.pass(MINUTE)
    await f.deliver(watcher)
    expect(await f.mail(watcher)).toHaveLength(2)
  })

  it('gathers notices of several monitors into one message, 20 seconds after the first', async () => {
    const f = await fixture()
    const [watcher, a, b] = [await f.session(), await f.session(), await f.session()]
    await f.monitor(watcher, { groupMs: undefined, note: 'check the build' })
    await f.finish(a)
    await f.finish(b)
    await f.poll()
    const first = await f.deliver(watcher)
    expect(await f.mail(watcher)).toEqual([])
    expect(first.outcome).toMatchObject({ again: { at: expect.any(Number) } })
    f.pass(MONITOR_GROUP_MS + MINUTE)
    await f.deliver(watcher)
    const [message, ...rest] = await f.mail(watcher)
    expect(rest).toEqual([])
    expect(message?.body).toContain('2 notices')
    expect(message?.body).toContain(a)
    expect(message?.body).toContain(b)
    expect(message?.body).toContain('Your note for session.finished: check the build')
  })

  it('is one job for one subscriber', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    const sub = await f.monitor(watcher)
    await f.monitor(watcher, { event: 'session.finished', filter: { agent: 'claude-code' } })
    await f.finish(worker)
    await f.poll()
    const key = `${sub.subscriberKind}:${watcher}`
    expect(
      await f.store.database.jobs.get(f.store.workspaceId, MONITOR_DELIVERY_JOB.kind, key),
    ).toBeDefined()
    f.pass(MINUTE)
    await f.deliver(watcher)
    expect(await f.mail(watcher)).toHaveLength(1)
  })

  it('wakes a sleeping agent only when it asked to be woken', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    const waits = await f.monitor(watcher)
    await f.finish(worker)
    await f.poll()
    f.pass(MINUTE)
    await f.deliver(watcher)
    expect((await f.mail(watcher)).map((m) => m.lifecycle)).toEqual(['wait'])
    await f.services.issues.attention.subscriptionRemove(f.writer, waits.id)
    await f.monitor(watcher, { wake: true })
    await f.finish(worker)
    await f.poll()
    f.pass(MINUTE)
    await f.deliver(watcher)
    expect((await f.mail(watcher)).map((m) => m.lifecycle).sort()).toEqual(['wait', 'wake'])
  })

  it('matches filters, children and the subtree, and no other', async () => {
    const f = await fixture()
    const epic = await f.task('Epic')
    const child = await f.task('Child', epic.id)
    const leaf = await f.task('Leaf', child.id)
    const watcher = await f.session(epic.id)
    const own = (sourceRef: string, over: Partial<Subscription> = {}) =>
      f.monitor(watcher, { event: 'issue.closed', sourceKind: 'relationship', sourceRef, ...over })
    const children = await own('my-children')
    const subtree = await own('my-subtree')
    const canceled = await own('my-subtree', { filter: { reason: 'cancelled' } })
    await f.services.issues.crud.close(f.writer, leaf.id)
    await f.poll()
    const count = async (id: string) => (await f.store.monitorNotices.recent(id, 10)).length
    expect(await Promise.all([children, subtree, canceled].map((m) => count(m.id)))).toEqual([
      0, 1, 0,
    ])
    await f.services.issues.crud.close(f.writer, child.id, 'cancelled')
    await f.poll()
    expect(await Promise.all([children, subtree, canceled].map((m) => count(m.id)))).toEqual([
      1, 2, 1,
    ])
  })

  it('does not tell an agent of its own turn or of what it caused', async () => {
    const f = await fixture()
    const target = await f.task('Target')
    const watcher = await f.session()
    const turns = await f.monitor(watcher)
    const closed = await f.monitor(watcher, {
      event: 'issue.closed',
      sourceKind: 'issue',
      sourceRef: target.id,
    })
    await f.finish(watcher)
    await f.services.issues.crud.close(f.writer, target.id, 'done', { actorSessionId: watcher })
    await f.poll()
    for (const { id } of [turns, closed])
      expect(await f.store.monitorNotices.recent(id, 10)).toEqual([])
  })

  it('reports a start, a prompt and an offer from the saved record', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const events = ['session.started', 'prompt.opened', 'offer.posted']
    const subs = await Promise.all(events.map((event) => f.monitor(watcher, { event })))
    const worker = await f.session()
    const at = new Date().toISOString()
    await f.writer.commit({
      write: async (scope) => {
        await f.store.interactions.insert({
          id: 'ixn_1',
          sessionId: worker,
          kind: 'question',
          payload: { v: 1, questions: [] },
          source: 'protocol',
          answerable: 'structured',
          fingerprint: 'runtime:ixn_1',
          askedAt: at,
        } as never)
        await f.store.sessions.setOffer(scope, worker, {
          message: 'Ready to `merge`',
          actions: [{ label: 'Merge', prompt: 'Merge it' }],
          createdAt: at,
        })
      },
    })
    await f.react()
    const texts = await Promise.all(
      subs.map(async ({ id }) => (await f.store.monitorNotices.recent(id, 10)).map((n) => n.text)),
    )
    expect(texts.map((t) => t.length)).toEqual([1, 1, 1])
    expect(texts[0]?.[0]).toContain(`(${worker}) started`)
    expect(texts[1]?.[0]).toContain('opened a prompt (question)')
    expect(texts[2]?.[0]).toContain('posted an offer: Ready to merge')
  })

  it('tells a task through its coordinator, and a person’s phone when asked', async () => {
    const f = await fixture()
    const [home, target] = [await f.task('Home'), await f.task('Target')]
    const [peer, lead] = [await f.session(home.id), await f.session(home.id)]
    await f.services.issues.crud.setCoordinator(f.writer, home.id, lead)
    await f.monitor(home.id, {
      event: 'issue.closed',
      sourceKind: 'issue',
      sourceRef: target.id,
      deliverNotify: true,
    })
    await f.services.issues.crud.close(f.writer, target.id)
    await f.poll()
    f.pass(MINUTE)
    await f.deliver(home.id)
    expect(await f.mail(lead)).toHaveLength(1)
    expect(await f.mail(peer)).toEqual([])
    expect(f.pushed).toEqual([{ userId: f.me, title: 'Podium: issue.closed' }])
    expect(await f.store.events.listEventsSince(0, { kinds: ['steward.notify'] })).toHaveLength(1)
  })
})

describe('monitors: when they end', () => {
  it('ends a `once` monitor with its first notice, and not with a sample', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    const sub = await f.monitor(watcher, { once: true })
    await f.writer.commit({ write: async () => await f.engineAt().test(sub) })
    await f.deliver(watcher)
    expect(await f.mail(watcher)).toHaveLength(1)
    expect(await f.store.events.getSubscription(sub.id)).toBeDefined()
    await f.finish(worker)
    await f.finish(worker)
    await f.poll()
    f.pass(MINUTE)
    await f.deliver(watcher)
    const [, last] = await f.mail(watcher)
    expect(last?.body).toContain('1 notice.')
    expect(await f.store.events.getSubscription(sub.id)).toBeUndefined()
  })

  it('matches nothing after its end time, and is off when paused', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    const over = await f.monitor(watcher, {
      expiresAt: new Date(Date.now() - MINUTE).toISOString(),
    })
    const paused = await f.monitor(worker, {})
    await f.services.issues.attention.subscriptionSetEnabled(f.writer, paused.id, false)
    await f.finish(worker)
    await f.finish(watcher)
    await f.poll()
    expect(await f.store.monitorNotices.recent(over.id, 10)).toEqual([])
    expect(await f.store.monitorNotices.recent(paused.id, 10)).toEqual([])
    // The next one it adds takes the place of the one that is over.
    await f.monitor(watcher)
    expect(await f.store.events.getSubscription(over.id)).toBeUndefined()
  })

  it('forgets a sent notice after a week', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    const sub = await f.monitor(watcher)
    await f.finish(worker)
    await f.poll()
    f.pass(MINUTE)
    expect((await f.deliver(watcher)).outcome).toMatchObject({ again: {} })
    f.pass(NOTICE_KEEP_MS + MINUTE)
    expect((await f.deliver(watcher)).outcome).toBe('done')
    expect(await f.store.monitorNotices.recent(sub.id, 10)).toEqual([])
  })
})

describe('monitors: brakes', () => {
  it(`keeps at most ${MONITOR_ACTIVE_MAX} on for one subscriber`, async () => {
    const f = await fixture()
    const watcher = await f.session()
    const subs: Subscription[] = []
    for (let i = 0; i < MONITOR_ACTIVE_MAX; i++) subs.push(await f.monitor(watcher))
    await expect(f.monitor(watcher)).rejects.toThrow(/at most 50/)
    const { attention } = f.services.issues
    await attention.subscriptionSetEnabled(f.writer, subs[0]!.id, false)
    await f.monitor(watcher)
    await expect(attention.subscriptionSetEnabled(f.writer, subs[0]!.id, true)).rejects.toThrow(
      /at most 50/,
    )
  })

  it('sends a busy monitor once an hour, and says so', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    const sub = await f.monitor(watcher)
    const raise = async (key: string) =>
      await f.engineAt().raise([
        {
          event: 'session.finished',
          key,
          at: new Date(f.now()).toISOString(),
          sessionId: worker,
          facts: {},
        },
      ])
    for (let i = 0; i < MONITOR_HOURLY_NOTICES; i++) {
      await raise(`k${i}`)
      await f.deliver(watcher)
    }
    expect(await f.mail(watcher)).toHaveLength(MONITOR_HOURLY_NOTICES)
    await raise('over')
    await f.deliver(watcher)
    expect(await f.mail(watcher)).toHaveLength(MONITOR_HOURLY_NOTICES)
    const [held] = await f.store.monitorNotices.recent(sub.id, 1)
    expect(Date.parse(held!.dueAt) % (60 * MINUTE)).toBe(0)
    f.pass(60 * MINUTE)
    await f.deliver(watcher)
    const messages = await f.mail(watcher)
    expect(messages).toHaveLength(MONITOR_HOURLY_NOTICES + 1)
    expect(messages.filter((m) => m.body.includes('once an hour'))).toHaveLength(1)
  })
})

describe('monitors: rights', () => {
  it('lets a person watch all of their own work, and no agent yet', async () => {
    const f = await fixture()
    const home = await f.task('Home')
    const watcher = await f.session(home.id)
    const mine = { event: 'session.finished', source: { kind: 'mine' as const, ref: '' } }
    await expect(f.agent(watcher, home.id).issues.subscriptionAdd(mine)).rejects.toThrow(
      /away-mode overseer/,
    )
    const sub = await f.person.issues.subscriptionAdd({
      ...mine,
      subscriber: { kind: 'session', id: watcher },
    })
    expect(sub).toMatchObject({ sourceKind: 'mine', sourceRef: f.me, subscriberId: watcher })
    await expect(
      f.person.issues.subscriptionAdd({
        event: 'session.finished',
        source: { kind: 'mine', ref: 'usr_other' },
        subscriber: { kind: 'session', id: watcher },
      }),
    ).rejects.toThrow(/only your own/)
  })

  it('checks the rights again before it sends', async () => {
    const f = await fixture()
    const [watcher, worker] = [await f.session(), await f.session()]
    // An agent's `mine`, as if it had been the overseer when it was added.
    const lost = await f.monitor(watcher, { createdBySessionId: watcher })
    await f.finish(worker)
    await f.poll()
    // A notice about a session of another person.
    const other = await f.monitor(watcher, { sourceKind: 'session', sourceRef: worker })
    const at = new Date(f.now()).toISOString()
    await f.store.monitorNotices.add({
      monitorId: other.id,
      occurrence: 'private',
      subscriberKind: 'session',
      subscriberId: watcher,
      event: 'session.finished',
      text: 'secret',
      privateToUserId: asUserId('usr_other'),
      sessionId: worker,
      issueId: null,
      causedBySessionId: null,
      at,
      createdAt: at,
      dueAt: at,
      hourly: false,
    })
    f.pass(MINUTE)
    await f.deliver(watcher)
    expect(await f.mail(watcher)).toEqual([])
    for (const { id } of [lost, other])
      expect((await f.store.monitorNotices.recent(id, 10)).map((n) => n.state)).toEqual(['dropped'])
  })

  it('goes with a deleted session', async () => {
    const f = await fixture()
    const watcher = await f.session()
    await f.monitor(watcher)
    await f.writer.commit({
      write: async (scope) =>
        await f.store.sessions.softDeleteSessions(
          scope,
          [watcher],
          new Date().toISOString(),
          'standalone',
        ),
    })
    await f.react()
    expect(await f.store.events.listSubscriptions({ subscriberId: watcher })).toEqual([])
  })
})

describe('monitor commands', () => {
  it('adds, shows, tests, pauses and removes an agent’s own, beside plain subscriptions', async () => {
    const f = await fixture()
    const home = await f.task('Home')
    const away = await f.task('Elsewhere')
    const watcher = await f.session(home.id)
    const agent = f.agent(watcher, home.id)
    const sub = await agent.issues.subscriptionAdd({
      event: 'issue.stage_changed',
      source: { kind: 'issue', ref: home.id },
      filter: { to: 'review' },
      groupMs: 60_000,
      wake: true,
      note: 'look',
      expiresAt: new Date(Date.now() + 60 * MINUTE).toISOString(),
    })
    expect(sub).toMatchObject({
      subscriberKind: 'session',
      subscriberId: watcher,
      createdBySessionId: watcher,
      filter: { to: 'review' },
      wake: true,
    })
    // The old command's rows, on the same table.
    const plain = await agent.issues.subscriptionAdd({
      event: 'issue.closed',
      source: { kind: 'issue', ref: home.id },
    })
    expect((await agent.issues.subscriptionList()).map((s) => s.id).sort()).toEqual(
      [sub.id, plain.id].sort(),
    )
    await agent.issues.monitorTest({ id: sub.id })
    const shown = await agent.issues.monitorShow({ id: sub.id })
    expect(shown.monitor).toMatchObject({ id: sub.id, note: 'look' })
    expect(shown.notices).toMatchObject([{ state: 'pending' }])

    const submit = async (command: string, input: unknown) =>
      (
        (await agent.sync.submit({
          mutationId: `mut_${Math.random().toString(36).slice(2)}`,
          command,
          version: 1,
          input,
        })) as { outcome: string }
      ).outcome
    const id = subscriptionRowIdOf(sub)
    expect(await submit('records.subscription.edit', { id, patch: { enabled: false } })).toBe(
      'applied',
    )
    await expect(agent.issues.monitorTest({ id: sub.id })).rejects.toThrow(/paused/)
    expect(await submit('records.subscription.remove', { id })).toBe('applied')
    expect(await f.store.monitorNotices.recent(sub.id, 10)).toEqual([])

    // Another agent's monitor is an unknown one.
    const stranger = f.agent(await f.session(away.id), away.id)
    await expect(stranger.issues.monitorShow({ id: plain.id })).rejects.toThrow(/no monitor/)
  })

  it('refuses what the catalogue does not have, and a source outside the subtree', async () => {
    const f = await fixture()
    const [home, away] = [await f.task('Home'), await f.task('Elsewhere')]
    const watcher = await f.session(home.id)
    const add = (over: object, outside = false) =>
      f.agent(watcher, home.id, outside).issues.subscriptionAdd({
        event: 'issue.closed',
        source: { kind: 'issue', ref: home.id },
        ...over,
      })
    await expect(add({ event: 'issue.exploded' })).rejects.toThrow(/no event/)
    await expect(add({ filter: { colour: 'red' } })).rejects.toThrow(/no filter/)
    await expect(add({ expiresAt: '2020-01-01T00:00:00.000Z' })).rejects.toThrow(/in the future/)
    await expect(add({ source: { kind: 'issue', ref: away.id } })).rejects.toThrow(/outside your/)
    await expect(add({ source: { kind: 'issue', ref: away.id } }, true)).resolves.toMatchObject({
      sourceRef: away.id,
    })
  })
})
