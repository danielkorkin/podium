/**
 * Apple push against a real store, real sign-ins and a fake APNs: who gets a push, what it says,
 * and what stays in the database when Apple refuses, a phone changes hands or the process dies.
 */
import { inspect } from 'node:util'
import {
  type AgentRuntimeState,
  asIssueId,
  asSessionId,
  firstAdminMemberId,
  type RegisterPushDeviceRequest,
  type UserId,
} from '@podium/model'
import { fixtureWriteScope } from '@podium/sync/testing'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { composedLedgerOf } from '../../ledger-composition'
import { forgetPushDevice, registerPushDeviceRoute } from '../../push-device-route'
import type { SessionStore } from '../../store'
import { seedAgentSessions } from '../../test-support/agent-session-rows'
import { captureLogs } from '../../test-support/capture-logs'
import {
  type FakeApns,
  readProviderToken,
  startFakeApns,
  testApnsKey,
} from '../../test-support/fake-apns'
import { issueRowFixture } from '../../test-support/issue-row'
import { crashBetweenEffectAndFinish, runJobNow } from '../../test-support/jobs'
import { openTestStore } from '../../test-support/open-test-store'
import { seedSessionRow } from '../../test-support/session-row-seed'
import { expectConstantStatements } from '../../test-support/statement-count'
import { cookieOf, httpsFacts, openTestIdentity } from '../../test-support/test-identity'
import { createJobKinds, type JobKinds } from '../jobs/kinds'
import { NotificationDelivery } from '../notify/delivery'
import { defineAppleActivityJob } from './activity-job'
import { APPLE_ACTIVITY_JOB } from './activity-job-kind'
import { sendAppleAlerts } from './alert'
import { APPLE_ALERT_RETRY } from './alert-retry'
import { defineAlertRetryJob } from './alert-retry-job'
import type { ApnsClient } from './apns-client'
import { appleActivityLook } from './reactions'
import { serverIdOf } from './recipients'
import { APPLE_PUSH_COMMANDS_TRPC, type ApplePushState, sendAppleTest } from './registry'
import { workSummaryOf } from './summary'
import { ACTIVITY_MAX_MS, ALERT_RETRIES, HOLD_AFTER_SERVER_ERROR_MS } from './timing'

const BUNDLE = 'com.example.podium'
const { key, publicKey } = testApnsKey()
const IDS = { keyId: 'ABCDE12345', teamId: 'TEAM123456', bundleId: BUNDLE }
const T0 = Date.now()
/** A distinct token per name, as hexadecimal as Apple's. */
const hex = (name: string) => Buffer.from(name.padEnd(16, '.')).toString('hex')

let store: SessionStore
let identity: Awaited<ReturnType<typeof openTestIdentity>>
let apns: FakeApns
let client: ApnsClient
let kinds: JobKinds
let clock: number
let app: Hono
let alice: UserId
let bob: UserId

async function open() {
  store = await openTestStore(':memory:')
  identity = await openTestIdentity(store)
  alice = firstAdminMemberId()
  bob = await identity.addMember({ name: 'Bob', email: 'bob@example.com' })
  app = new Hono()
  registerPushDeviceRoute(app, () => ({ store, memberOfRequest: identity.memberOfRequest }))
}

beforeEach(async () => {
  clock = T0
  apns = await startFakeApns()
  client = apns.client()
  kinds = createJobKinds()
  defineAppleActivityJob(kinds, { client, now: () => clock })
  await open()
})
afterEach(async () => {
  await apns.close()
  await store.close()
})

const state = (userId = alice): ApplePushState => ({
  store,
  callerUserId: userId,
  requireAdmin: () => {},
})
const configure = async (patch = {}) =>
  await APPLE_PUSH_COMMANDS_TRPC.configure.handler(state(), { key, ...IDS, ...patch })

/** A phone signed in as `userId`. */
async function phone(userId: UserId, deviceName = 'iPhone') {
  const accountId = (await store.users.get(userId))?.accountId
  if (!accountId) throw new Error('the member has no account')
  const signIn = await identity.workspace.core.deviceSignIns.create(
    accountId,
    { kind: 'phone', name: deviceName },
    'cookie',
    httpsFacts(),
  )
  const call = async (method: string, body?: unknown) =>
    await app.request('https://podium.test/auth/push-device', {
      method,
      headers: { cookie: cookieOf(signIn), 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  return {
    id: signIn.deviceSignInId,
    register: async (body: Partial<RegisterPushDeviceRequest> = {}) =>
      await call('POST', { bundleId: BUNDLE, environment: 'sandbox', ...body }),
    forget: async () => await call('DELETE'),
    signOut: async () => {
      await identity.workspace.core.deviceSignIns.revoke(signIn.deviceSignInId, {
        byAccount: accountId,
      })
    },
    row: async () => await store.pushDevices.get(signIn.deviceSignInId),
  }
}

const agent = (phase: AgentRuntimeState['phase'], at = clock, more = {}): AgentRuntimeState => ({
  phase,
  since: new Date(at).toISOString(),
  nativeSubagentCount: 0,
  ...more,
})

/** A running session of `owner`, on a machine that is online. */
async function session(
  id: string,
  owner: UserId,
  agentState: AgentRuntimeState,
  patch: Record<string, unknown> = {},
) {
  const machineId = store.hostMachine?.id
  if (!machineId) throw new Error('the store has a machine')
  await store.transact(async () => {
    if (!(await store.sessions.getSession(asSessionId(id))))
      await seedAgentSessions(store, [id], owner)
    const row = await store.sessions.getSession(asSessionId(id))
    if (!row) throw new Error('seeded')
    await seedSessionRow(store, fixtureWriteScope(), {
      ...row,
      status: 'live',
      name: `Session ${id}`,
      agentState,
      agentStateLive: true,
      lastActiveAt: agentState.since,
      ...patch,
    })
  })
  await store.machineLinks.hold(machineId, 'test-holder', 'here', Date.now())
}

const look = async (userId = alice) =>
  await runJobNow(store.database, kinds, {
    kind: APPLE_ACTIVITY_JOB.kind,
    workspace: store.workspaceId,
    key: userId,
  })
const propsOf = (index = -1) =>
  JSON.parse(apns.pushes.at(index)?.payload.aps['content-state'].props)
const about = { kind: 'session', id: 'session-1', event: 'turn-1' } as const
const NOTICE = { title: 'Fix login needs you', body: 'Which way?', about }

describe('the configuration', () => {
  it('seals the key and never gives it back, not even in the audit', async () => {
    const answer = await configure()
    expect(answer).toMatchObject({ configured: true, ...IDS })
    const secrets = await store.secrets.applePushKey()
    expect(JSON.parse(secrets ?? '')).toEqual({ key, keyId: IDS.keyId, teamId: IDS.teamId })
    const audit = await store.settingsAudit.list()
    expect(JSON.stringify(audit)).toContain('applePush.configure')
    const body = key.split('\n')[1] ?? key
    expect(JSON.stringify([answer, audit, await store.settings.applePushConfig()])).not.toContain(
      body,
    )
  })

  it('needs the key again for another key ID, and not for another bundle ID', async () => {
    await expect(configure({ key: undefined })).rejects.toThrow('Add the key file')
    await configure()
    await expect(configure({ key: undefined, keyId: 'ZZZZZ99999' })).rejects.toThrow(
      'Add the key file',
    )
    await expect(configure({ key: 'not a key' })).rejects.toThrow('not an Apple push key')
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a') })
    expect(await configure({ key: undefined, bundleId: 'com.example.other' })).toMatchObject({
      bundleId: 'com.example.other',
    })
    // The old app's tokens are of no use.
    expect(await device.row()).toBeUndefined()
  })

  it('clears the key and every phone', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a') })
    expect(await APPLE_PUSH_COMMANDS_TRPC.clear.handler(state())).toEqual({
      configured: false,
      available: true,
    })
    expect(await device.row()).toBeUndefined()
    expect(await store.secrets.hasApplePushKey()).toBe(false)
  })

  it("tests the caller's own phones and says in words what is wrong", async () => {
    await expect(sendAppleTest(state(), client)).rejects.toThrow('not set up')
    await configure()
    await (await phone(alice, "Alice's phone")).register({ deviceToken: hex('a') })
    await (await phone(bob)).register({ deviceToken: hex('b') })
    expect(await sendAppleTest(state(), client)).toEqual([
      { deviceName: "Alice's phone", ok: true },
    ])
    expect(apns.pushes.map((push) => push.token)).toEqual([hex('a')])
    expect(readProviderToken(apns.pushes[0]?.headers.authorization, publicKey).valid).toBe(true)
    apns.answer(() => ({ status: 403, body: { reason: 'InvalidProviderToken' } }))
    expect(await sendAppleTest(state(), client)).toEqual([
      {
        deviceName: "Alice's phone",
        ok: false,
        reason: 'InvalidProviderToken',
        message:
          'Apple rejected the key. Check the key ID and the team ID, and that the key is not revoked.',
      },
    ])
  })
})

describe('a registration', () => {
  it('is refused until push is set up, for another app, and without a sign-in', async () => {
    const device = await phone(alice)
    const refused = await device.register({ deviceToken: hex('a') })
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'not-configured' }])
    await configure()
    const wrong = await device.register({ bundleId: 'com.example.other' })
    expect([wrong.status, await wrong.json()]).toEqual([409, { error: 'wrong-bundle' }])
    expect((await device.register({ deviceToken: 'not hexadecimal' })).status).toBe(400)
    const anonymous = await app.request('https://podium.test/auth/push-device', { method: 'POST' })
    expect(anonymous.status).toBe(401)
  })

  it('keeps what a later one leaves out, and removes what it says is null', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a'), startToken: hex('s'), private: true })
    await device.register({ startToken: null })
    expect(await device.row()).toMatchObject({
      deviceToken: hex('a'),
      startToken: null,
      private: true,
    })
    // Another build of the app: its tokens are new, the person's choice is not.
    await device.register({ environment: 'production', deviceToken: hex('b') })
    expect(await device.row()).toMatchObject({ deviceToken: hex('b'), private: true })
    expect((await device.forget()).status).toBe(200)
    expect(await device.row()).toBeUndefined()
  })

  it('takes the tokens along when the phone changes hands', async () => {
    await configure()
    const before = await phone(alice)
    await before.register({ deviceToken: hex('same phone'), startToken: hex('start') })
    const after = await phone(bob)
    await after.register({ deviceToken: hex('same phone'), startToken: hex('start') })
    expect(await before.row()).toMatchObject({ deviceToken: null, startToken: null })
    await sendAppleAlerts(store, alice, NOTICE, client)
    expect(apns.pushes).toEqual([])
  })
})

describe('an alert', () => {
  it("goes to the member's own phones and opens the session on the right server", async () => {
    await configure()
    await (await phone(alice)).register({ deviceToken: hex('a') })
    await (await phone(bob)).register({ deviceToken: hex('b') })
    await sendAppleAlerts(store, bob, NOTICE, client)
    expect(apns.pushes).toHaveLength(1)
    const [push] = apns.pushes
    expect(push?.token).toBe(hex('b'))
    expect(push?.headers).toMatchObject({
      'apns-topic': BUNDLE,
      'apns-push-type': 'alert',
      'apns-priority': '10',
    })
    expect(push?.payload).toEqual({
      aps: {
        alert: { title: NOTICE.title, body: NOTICE.body },
        sound: 'default',
        'thread-id': 'session:session-1',
      },
      podium: { serverId: await serverIdOf(store), sessionId: 'session-1' },
    })
    // A repeat replaces the first on the phone.
    await sendAppleAlerts(store, bob, NOTICE, client)
    const ids = apns.pushes.map((sent) => sent.headers['apns-collapse-id'])
    expect(ids[1]).toBe(ids[0])
    expect(String(ids[0]).length).toBeLessThanOrEqual(64)
  })

  it('says nothing readable on a private phone', async () => {
    await configure()
    await (await phone(alice)).register({ deviceToken: hex('a'), private: true })
    await sendAppleAlerts(store, alice, NOTICE, client)
    expect(apns.pushes[0]?.payload.aps.alert).toEqual({
      title: 'Podium',
      body: 'An agent needs you',
    })
  })

  it.each([
    ['signed out', async (device: Awaited<ReturnType<typeof phone>>) => await device.signOut()],
    [
      'was disabled',
      async () =>
        await identity.workspace.memberships.disable({
          actor: { memberId: alice },
          memberId: bob,
        }),
    ],
  ])('does not reach a phone whose member %s, though the row is still there', async (_n, end) => {
    await configure()
    const device = await phone(bob)
    await device.register({ deviceToken: hex('b') })
    await end(device)
    await sendAppleAlerts(store, bob, NOTICE, client)
    expect(apns.pushes).toEqual([])
    expect(await device.row()).toBeUndefined()
  })

  it('forgets a dead token, and keeps one registered after Apple says it died', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a') })
    const registeredAt = (await device.row())?.registeredAt ?? 0
    const gone = (timestamp: number) => () => ({
      status: 410,
      body: { reason: 'Unregistered', timestamp },
    })
    apns.answer(gone(registeredAt - 1))
    await sendAppleAlerts(store, alice, NOTICE, client)
    expect((await device.row())?.deviceToken).toBe(hex('a'))
    apns.answer(gone(registeredAt + 1))
    await sendAppleAlerts(store, alice, NOTICE, client)
    expect((await device.row())?.deviceToken).toBeNull()
  })

  it('goes out without an ntfy topic, not while a window is visible, and never stops ntfy', async () => {
    await configure()
    await (await phone(alice)).register({ deviceToken: hex('a') })
    const topics: string[] = []
    let topic = ''
    const settings = await store.settings.getSettingsFor(alice)
    const delivery = new NotificationDelivery(
      {
        store,
        getSettings: () => ({
          ...settings,
          notifications: { ...settings.notifications, ntfyTopic: topic },
        }),
      },
      {
        ntfy: async (to) => {
          topics.push(to)
        },
        apple: async (from, user, notice) => await sendAppleAlerts(from, user, notice, client),
      },
    )
    await delivery.notifyExternal(NOTICE, alice)
    expect([apns.pushes.length, topics.length]).toEqual([1, 0])
    await delivery.notifyExternal(NOTICE, alice, async () => true)
    expect(apns.pushes).toHaveLength(1)
    topic = 'a-topic'
    apns.answer(() => ({ status: 500 }))
    await delivery.notifyExternal(NOTICE, alice)
    expect(topics).toEqual(['a-topic'])
  })

  it('a sign-out deletes the registration', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a') })
    await forgetPushDevice(store, device.id)
    expect(await device.row()).toBeUndefined()
  })
})

describe('an alert Apple did not take for a passing reason', () => {
  const BUSY = { status: 503, body: { reason: 'ServiceUnavailable' } }
  const waiting = async () => await store.database.jobs.ofKind(store.workspaceId, RETRY)
  const RETRY = APPLE_ALERT_RETRY.kind
  const retryAll = async () => {
    for (const { key: name } of await waiting())
      await runJobNow(store.database, kinds, {
        kind: RETRY,
        workspace: store.workspaceId,
        key: name,
      })
  }
  beforeEach(async () => {
    defineAlertRetryJob(kinds, client)
    await configure()
  })

  it('is tried again on that phone alone, and ntfy is not sent twice', async () => {
    await (await phone(alice)).register({ deviceToken: hex('good') })
    await (await phone(alice)).register({ deviceToken: hex('busy') })
    apns.answer((push) => (push.token === hex('busy') ? BUSY : { status: 200 }))
    const settings = await store.settings.getSettingsFor(alice)
    let ntfy = 0
    const delivery = new NotificationDelivery(
      {
        store,
        getSettings: () => ({
          ...settings,
          notifications: { ...settings.notifications, ntfyTopic: 'a-topic' },
        }),
      },
      {
        ntfy: async () => {
          ntfy++
        },
        apple: async (from, user, notice) => await sendAppleAlerts(from, user, notice, client),
      },
    )
    await delivery.notifyExternal({ title: 'A notice', body: 'About nothing stored' }, alice)
    expect(await waiting()).toHaveLength(1)
    apns.answer(() => ({ status: 200 }))
    await retryAll()
    expect(ntfy).toBe(1)
    expect(await waiting()).toEqual([])
    const busy = apns.pushes.filter((push) => push.token === hex('busy'))
    expect([apns.pushes.length, busy.length]).toEqual([3, 2])
    expect(busy[1]?.payload).toEqual(busy[0]?.payload)
    // The phone shows one alert even if the first did arrive.
    expect(busy[1]?.headers['apns-collapse-id']).toBe(busy[0]?.headers['apns-collapse-id'])
  })

  it('is given up after its last try', async () => {
    await (await phone(alice)).register({ deviceToken: hex('a') })
    apns.answer(() => BUSY)
    await sendAppleAlerts(store, alice, { title: 'A notice', body: '' }, client)
    let tries = 0
    // Each run counts on from the last one's attempts.
    for (; tries < 10 && (await waiting()).length > 0; tries++) await retryAll()
    expect(tries).toBe(ALERT_RETRIES)
    expect(apns.pushes).toHaveLength(1 + ALERT_RETRIES)
    expect(await waiting()).toEqual([])
  })

  it('is not tried again when Apple refuses it for good', async () => {
    await (await phone(alice)).register({ deviceToken: hex('a') })
    apns.answer(() => ({ status: 403, body: { reason: 'InvalidProviderToken' } }))
    await sendAppleAlerts(store, alice, NOTICE, client)
    expect(await waiting()).toEqual([])
  })

  it('is dropped once it is over, or the phone is signed out', async () => {
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a') })
    const asks = agent('needs_user', clock, { need: { kind: 'question' } })
    await session('one', alice, asks)
    const notice = {
      title: 'One needs you',
      body: 'Which way?',
      about: { kind: 'session', id: 'one', event: asks.since, stateSince: asks.since },
    } as const
    apns.answer(() => BUSY)
    const failOnce = async () => {
      await sendAppleAlerts(store, alice, notice, client)
      expect(await waiting()).toHaveLength(1)
      apns.pushes.length = 0
    }
    await failOnce()
    await session('one', alice, agent('working', clock + 1_000))
    await retryAll()
    expect(apns.pushes).toEqual([])
    // Still waiting: it goes out, as the phone wants it by now.
    await session('one', alice, asks)
    await failOnce()
    await device.register({ private: true })
    apns.answer(() => ({ status: 200 }))
    await retryAll()
    expect(apns.pushes.map((push) => push.payload.aps.alert)).toEqual([
      { title: 'Podium', body: 'An agent needs you' },
    ])
    apns.answer(() => BUSY)
    await failOnce()
    await device.signOut()
    await retryAll()
    expect(apns.pushes).toEqual([])
    expect(await waiting()).toEqual([])
  })
})

describe('the logs', () => {
  it('hold no key and no device token, whatever goes wrong', async () => {
    defineAlertRetryJob(kinds, client)
    const logs = captureLogs()
    try {
      await configure()
      const device = await phone(alice)
      await device.register({ deviceToken: hex('device'), startToken: hex('start') })
      await session('one', alice, agent('working'))
      const everySend = async () => {
        await sendAppleAlerts(store, alice, NOTICE, client)
        answers.push(await sendAppleTest(state(), client).catch((error: unknown) => error))
        answers.push(await look().catch((error: unknown) => error))
        for (const row of await store.database.jobs.ofKind(
          store.workspaceId,
          APPLE_ALERT_RETRY.kind,
        ))
          await runJobNow(store.database, kinds, {
            kind: APPLE_ALERT_RETRY.kind,
            workspace: store.workspaceId,
            key: row.key,
          })
      }
      const answers: unknown[] = []
      await everySend()
      for (const [status, reason] of [
        [403, 'InvalidProviderToken'],
        [503, 'ServiceUnavailable'],
        [400, 'BadDeviceToken'],
      ] as const) {
        apns.answer(() => ({ status, body: { reason } }))
        await everySend()
        await device.register({ deviceToken: hex('device'), startToken: hex('start') })
      }
      // What is sealed is no key at all, then not even readable.
      for (const text of [
        JSON.stringify({ key: 'LEAKBROKENKEY', keyId: IDS.keyId, teamId: IDS.teamId }),
        'LEAKBROKENTEXT and more',
      ]) {
        await store.secrets.setApplePushKey(text, new Date().toISOString(), async () => {})
        await everySend()
      }
      const jobs = [
        ...(await store.database.jobs.ofKind(store.workspaceId, APPLE_ALERT_RETRY.kind)),
        ...(await store.database.jobs.ofKind(store.workspaceId, APPLE_ACTIVITY_JOB.kind)),
      ]
      // `inspect` shows an error's message, stack and cause, which JSON leaves out.
      const text = inspect([logs.records, answers, jobs], {
        depth: null,
        maxArrayLength: null,
        maxStringLength: null,
      })
      expect(logs.records.length).toBeGreaterThan(5)
      for (const secret of [
        ...key.split('\n').filter((line) => line !== '' && !line.startsWith('-----')),
        // An error quotes only the start of a text it cannot read.
        'LEAK',
        hex('device'),
        hex('start'),
        'bearer ',
      ])
        expect(text).not.toContain(secret)
      expect(text).toContain('InvalidProviderToken')
      expect(text).toContain('the stored Apple push key cannot be read')
    } finally {
      logs.restore()
    }
  })
})

describe('the summary', () => {
  it("counts the member's own work and names what has waited longest", async () => {
    const owner = { ownerUserId: alice, createdByActor: alice, createdByOnBehalfOf: alice }
    const task = (id: string, patch = {}) =>
      issueRowFixture({
        id,
        title: `Task ${id}`,
        seq: 7,
        parentId: null,
        branch: null,
        worktreePath: null,
        linearId: null,
        ...owner,
        ...patch,
      } as never) as never
    await store.transact(async () => {
      for (const row of [
        task('root'),
        task('done', { seq: 8, parentId: 'root', stage: 'done' }),
        task('open', { seq: 9, parentId: 'root' }),
        task('second', { seq: 10 }),
        task('asks', { seq: 11, parentId: 'second' }),
        task('runs', { seq: 12, parentId: 'second' }),
        task('idle', { seq: 13, parentId: 'second' }),
      ])
        await store.issues.upsertIssue(fixtureWriteScope(), row)
    })
    const on = (id: string) => ({ issueId: asIssueId(id) })
    await session('of bob', bob, agent('working'), on('idle'))
    await session('second', alice, agent('working', clock - 5_000), on('runs'))
    await session('working', alice, agent('working'), on('open'))
    // Nothing needs the person: the task worked on last.
    expect((await workSummaryOf(store, alice, clock)).top).toMatchObject({
      issueId: 'root',
      title: 'Task root',
      done: 1,
      waiting: 0,
      working: 1,
      total: 2,
    })
    await session(
      'newer',
      alice,
      agent('needs_user', clock - 1_000, { need: { kind: 'question' } }),
    )
    const failed = agent('errored', clock - 60_000)
    await session('older', alice, failed, { name: '/home/someone/app', ...on('asks') })
    const summary = await workSummaryOf(store, alice, clock)
    expect(summary).toMatchObject({
      working: 2,
      waiting: 2,
      newestWaitAt: clock - 1_000,
      needs: {
        sessionId: 'older',
        title: 'older',
        kind: 'error',
        text: 'unknown — needs a look.',
        since: new Date(clock - 60_000).toISOString(),
      },
      // The task of what needs the person, though another was worked on since. Bob's agent on it
      // is Bob's.
      top: { issueId: 'second', title: 'Task second', done: 0, waiting: 1, working: 1, total: 3 },
    })
    // What needs the person has no task: no other task's progress under its question.
    await session('older', alice, failed, { issueId: null })
    expect(await workSummaryOf(store, alice, clock)).toMatchObject({
      needs: { sessionId: 'older' },
      top: null,
    })
    expect(await workSummaryOf(store, bob, clock)).toMatchObject({ working: 1, waiting: 0 })
  })

  it('leaves to a live coordinator what is not for a person to answer', async () => {
    const question = agent('idle', clock, { idle: { kind: 'question' } })
    const interrupted = agent('idle', clock, { idle: { kind: 'interrupted' } })
    const task = (id: string, seq: number, parentId: string | null, lead: string | null) =>
      issueRowFixture({
        id,
        seq,
        parentId,
        coordinatorSessionId: lead,
        branch: null,
        worktreePath: null,
        linearId: null,
        ownerUserId: alice,
        createdByActor: alice,
        createdByOnBehalfOf: alice,
      } as never) as never
    // The seat is claimed on the epic; the agents sit on a task two levels down.
    await store.transact(async () => {
      for (const row of [
        task('epic', 1, null, 'lead'),
        task('phase', 2, 'epic', null),
        task('leaf', 3, 'phase', null),
        task('other', 4, null, null),
      ])
        await store.issues.upsertIssue(fixtureWriteScope(), row)
    })
    const on = (id: string) => ({ issueId: asIssueId(id) })
    await session('lead', alice, agent('working'), on('epic'))
    await session('asks', alice, question, on('leaf'))
    await session('offers', alice, agent('idle'), on('leaf'))
    await store.transact(
      async () =>
        await store.sessions.setOffer(fixtureWriteScope(), asSessionId('offers'), {
          message: 'Ready',
          actions: [],
          createdAt: new Date(clock).toISOString(),
        }),
    )
    // Interrupted by the person: nobody's to answer, with a coordinator or without.
    await session('stopped', alice, interrupted, on('other'))
    const seen = async () => {
      const { waiting, needs } = await workSummaryOf(store, alice, clock)
      return { waiting, first: needs?.sessionId ?? null }
    }
    expect(await seen()).toEqual({ waiting: 0, first: null })

    // Only a person can answer these two.
    const older = clock - 60_000
    await session(
      'permission',
      alice,
      agent('needs_user', older, { need: { kind: 'permission' } }),
      on('leaf'),
    )
    await session('failed', alice, agent('errored'), on('leaf'))
    expect(await seen()).toEqual({ waiting: 2, first: 'permission' })
    // The coordinator's own question is the person's, whichever task it sits on.
    await session('lead', alice, question, on('leaf'))
    expect(await seen()).toEqual({ waiting: 3, first: 'permission' })
    // Asleep it still answers; gone, its agents are the person's again.
    await session('lead', alice, agent('idle'), { ...on('epic'), status: 'hibernated' })
    expect(await seen()).toEqual({ waiting: 2, first: 'permission' })
    await session('lead', alice, agent('idle'), { ...on('epic'), status: 'exited' })
    expect(await seen()).toEqual({ waiting: 4, first: 'permission' })
  })

  it("says what an agent asks in the alert's words, and an offer by its first line", async () => {
    const long = `Which\nway? ${'x'.repeat(300)}`
    await session(
      'asks',
      alice,
      agent('needs_user', clock, { need: { kind: 'question', summary: long } }),
    )
    const asks = (await workSummaryOf(store, alice, clock)).needs
    expect(asks?.text.startsWith('Which way? xxx')).toBe(true)
    expect(asks?.text).toHaveLength(120)
    const createdAt = new Date(clock - 5_000).toISOString()
    await session('offers', alice, agent('idle'))
    await store.transact(
      async () =>
        await store.sessions.setOffer(fixtureWriteScope(), asSessionId('offers'), {
          message: 'Ready to merge\nThe rest stays out',
          actions: [],
          createdAt,
        }),
    )
    expect((await workSummaryOf(store, alice, clock)).needs).toMatchObject({
      sessionId: 'offers',
      kind: 'offer',
      text: 'Ready to merge',
      since: createdAt,
    })
  })

  it('leaves out a snoozed wait until the snooze ends', async () => {
    await session('waits', alice, agent('needs_user', clock, { need: { kind: 'permission' } }))
    const end = clock + 60_000
    await store.transact(
      async () =>
        await store.sessions.setSnooze(
          fixtureWriteScope(),
          alice,
          asSessionId('waits'),
          new Date(end).toISOString(),
        ),
    )
    expect(await workSummaryOf(store, alice, clock)).toMatchObject({
      waiting: 0,
      nextSnoozeEnd: end,
    })
    expect(await workSummaryOf(store, alice, end + 1)).toMatchObject({ waiting: 1 })
  })

  it('takes the same number of statements for 5 and for 200 sessions', async () => {
    await expectConstantStatements(
      {
        name: 'the all-work summary',
        setup: async (size) => {
          await store.close()
          await open()
          // Every agent on a task of its own, under an epic of its own with its own coordinator.
          const task = (id: string, seq: number, more: Record<string, unknown>) =>
            issueRowFixture({
              id,
              seq,
              parentId: null,
              branch: null,
              worktreePath: null,
              linearId: null,
              ownerUserId: alice,
              createdByActor: alice,
              createdByOnBehalfOf: alice,
              ...more,
            } as never) as never
          await store.transact(async () => {
            for (let i = 0; i < size; i++) {
              const lead = { coordinatorSessionId: `s${(i + 1) % size}` }
              await store.issues.upsertIssue(fixtureWriteScope(), task(`epic${i}`, i * 2 + 1, lead))
              await store.issues.upsertIssue(
                fixtureWriteScope(),
                task(`task${i}`, i * 2 + 2, { parentId: `epic${i}` }),
              )
            }
          })
          for (let i = 0; i < size; i++)
            await session(`s${i}`, alice, agent(i % 2 ? 'working' : 'needs_user'), {
              issueId: asIssueId(`task${i}`),
            })
          return store
        },
        target: (from) => from,
        run: async (from) => await workSummaryOf(from, alice, clock),
        check: (result, _store, size) =>
          expect(result).toMatchObject({
            working: Math.floor(size / 2),
            waiting: Math.ceil(size / 2),
          }),
      },
      16,
    )
  }, 60_000)
})

describe('the Live Activity job', () => {
  const card = (id: string, name = id) => ({ id, token: hex(name) })

  it('starts a card, keeps the one the phone reports current, and stays quiet otherwise', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ deviceToken: hex('a'), startToken: hex('start') })
    await look()
    expect(apns.pushes).toEqual([])
    await session('one', alice, agent('working'))
    await look()
    expect(apns.pushes).toHaveLength(1)
    expect(apns.pushes[0]).toMatchObject({
      token: hex('start'),
      headers: {
        'apns-push-type': 'liveactivity',
        'apns-topic': `${BUNDLE}.push-type.liveactivity`,
      },
      payload: { aps: { event: 'start' } },
    })
    expect(propsOf()).toMatchObject({ serverId: await serverIdOf(store), working: 1, waiting: 0 })
    await look()
    expect(apns.pushes).toHaveLength(1)

    await device.register({ activity: card('card-1') })
    // The card shows what the start said: nothing new to send.
    await look()
    expect(apns.pushes).toHaveLength(1)
    clock += 11_000
    await session('one', alice, agent('needs_user', clock, { need: { kind: 'question' } }))
    await look()
    expect(apns.pushes.at(-1)).toMatchObject({
      token: hex('card-1'),
      headers: { 'apns-priority': '10' },
      payload: { aps: { event: 'update' } },
    })
    expect(propsOf()).toMatchObject({
      working: 0,
      waiting: 1,
      needs: { sessionId: 'one', title: 'Session one', kind: 'question' },
    })
  })

  it("does not tell one member's phone about another's work", async () => {
    await configure()
    await (await phone(alice)).register({ startToken: hex('alice') })
    await (await phone(bob)).register({ startToken: hex('bob') })
    await session('of bob', bob, agent('working'))
    await look(alice)
    await look(bob)
    expect(apns.pushes.map((push) => push.token)).toEqual([hex('bob')])
  })

  it('does not send a second start after a crash', async () => {
    await configure()
    await (await phone(alice)).register({ startToken: hex('start') })
    await session('one', alice, agent('working'))
    const target = { kind: APPLE_ACTIVITY_JOB.kind, workspace: store.workspaceId, key: alice }
    // The hold is short, so the row is free again at once.
    const quick = createJobKinds()
    const kind = kinds.get(APPLE_ACTIVITY_JOB.kind)
    if (!kind) throw new Error('defined above')
    quick.define({ ...kind, holdMs: 300 })
    await crashBetweenEffectAndFinish(store.database, quick, target)
    await look()
    expect(apns.pushes).toHaveLength(1)
  })

  it('tries a start again when Apple did not take it, after the pause Apple asks for', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ startToken: hex('start') })
    await session('one', alice, agent('working'))
    apns.answer(() => ({ status: 503, body: { reason: 'ServiceUnavailable' } }))
    await look()
    apns.answer(() => ({ status: 200 }))
    await look()
    expect(apns.pushes).toHaveLength(1)
    clock += HOLD_AFTER_SERVER_ERROR_MS
    await session('one', alice, agent('working'))
    await look()
    expect(apns.pushes).toHaveLength(2)
    expect((await device.row())?.startClaimedAt).toBe(clock)
  })

  it('clears a card Apple calls dead and starts no other for the same work', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ startToken: hex('start'), activity: card('card-1') })
    await session('one', alice, agent('working'))
    apns.answer(() => ({
      status: 410,
      body: { reason: 'Unregistered', timestamp: Date.now() + 1_000 },
    }))
    await look()
    expect(await device.row()).toMatchObject({ activityToken: null, startToken: hex('start') })
    apns.answer(() => ({ status: 200 }))
    await look()
    await look()
    expect(apns.pushes).toHaveLength(1)
    expect(await device.row()).toMatchObject({ activityId: null, burstUsed: true })
  })

  it("after Apple's 8 hours only something new starts another card", async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ startToken: hex('start'), activity: card('card-1') })
    clock += ACTIVITY_MAX_MS + 60_000
    await session('one', alice, agent('working'))
    await look()
    await look()
    expect(apns.pushes).toEqual([])
    expect(await device.row()).toMatchObject({ activityToken: null, startClaimedAt: null })
    await session('two', alice, agent('needs_user', clock, { need: { kind: 'question' } }))
    await look()
    await look()
    expect(apns.pushes.map((push) => push.payload.aps.event)).toEqual(['start'])
  })

  it('is woken by a change of the work, once for a burst, for members with a phone', async () => {
    await configure()
    await (await phone(alice)).register({ startToken: hex('start') })
    await session('one', alice, agent('working'))
    // The first look composes the store as the worker does, with every server reaction.
    await look()
    const write = async (id: string, agentState: AgentRuntimeState) =>
      await composedLedgerOf(store)
        ?.writes.system('issues.server')
        .commit({
          write: async (scope) => {
            const row = await store.sessions.getSession(asSessionId(id))
            if (row) await seedSessionRow(store, scope, { ...row, agentState })
          },
        })
    const job = async (kind: string, key: string) =>
      await store.database.jobs.get(store.workspaceId, kind, key)
    const { kind } = appleActivityLook.jobKind
    expect(await job(kind, '')).toBeUndefined()
    await write('one', agent('needs_user'))
    await write('one', agent('errored'))
    expect(await job(kind, '')).toMatchObject({ revision: 2 })
    const reactionKinds = createJobKinds()
    reactionKinds.define(appleActivityLook.jobKind)
    const before = (await job(APPLE_ACTIVITY_JOB.kind, alice))?.revision ?? 0
    await runJobNow(store.database, reactionKinds, {
      kind,
      workspace: store.workspaceId,
      key: '',
    })
    expect((await job(APPLE_ACTIVITY_JOB.kind, alice))?.revision).toBe(before + 1)
    expect(await job(APPLE_ACTIVITY_JOB.kind, bob)).toBeUndefined()
  })

  it('stops at a phone that signed out', async () => {
    await configure()
    const device = await phone(alice)
    await device.register({ startToken: hex('start') })
    await session('one', alice, agent('working'))
    await device.signOut()
    await look()
    expect(apns.pushes).toEqual([])
  })
})
