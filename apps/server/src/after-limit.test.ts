/**
 * A SESSION WHOSE PLAN IS USED UP (POD-20): `sessions.limitOffer` and
 * `sessions.continueAfterLimit` through the tRPC router, against a fake daemon, and the
 * `sessions.after-limit` job run by hand. The harness's sentence is a captured one; accounts,
 * keys and fingerprints are obviously fake.
 */
import {
  type AgentKind,
  type AgentRuntimeState,
  asUserId,
  type CredentialId,
  firstAdminMemberId,
  type TranscriptItem,
} from '@podium/model'
import { CAP_MACHINE_QUERIES_V1, CAP_SESSION_ACCESS, homeIdFor } from '@podium/protocol'
import { CAP_MACHINE_COMMANDS_V1, type ControlMessage } from '@podium/protocol/daemon'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionRegistry } from './live/relay'
import { sealCredentialSecret } from './modules/credentials/vault'
import { createJobKinds } from './modules/jobs/kinds'
import {
  AFTER_LIMIT_JOB,
  chooseAfterLimit,
  continuationId,
  continueId,
  RESET_MARGIN_MS,
  waitByDefault,
} from './modules/sessions/after-limit'
import { defineAfterLimitJob } from './modules/sessions/after-limit-job'
import { appRouter } from './router'
import { SELF_HOSTED_WORKSPACE_ID } from './self-hosted-workspace'
import type { SessionStore } from './store'
import { newForm } from './test-support/agent-state-body'
import { OPERATOR, permissiveFixturePrincipal } from './test-support/capabilities'
import { reportInventoryToServer } from './test-support/daemon-inventory'
import { attachHostDaemon } from './test-support/host-daemon'
import { runJobNow } from './test-support/jobs'
import { reportToServer } from './test-support/machine-reports'
import { openTestStore } from './test-support/open-test-store'
import { requestPartsOf } from './test-support/request-parts'
import { runEnded, runStarted, scriptRestarts } from './test-support/session-run'
import {
  countStatements,
  quietBackgroundWork,
  settlePostCommitWork,
} from './test-support/statement-count'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const OTHER_PLAN = 'cred_00000000-0000-4000-8000-00000000c1ab' as CredentialId
const OTHER_HOME = homeIdFor(OTHER_PLAN, 'claude-code')
const SAME_ACCOUNT = 'cred_00000000-0000-4000-8000-00000000c1ac' as CredentialId

const HOUR = 3_600_000
/** Just now, so the sentence's "4am" is still to come. */
const STOPPED = new Date(Date.now() - 60_000).toISOString()
const SENTENCE = "You've hit your 5-hour limit · resets 4am (America/New_York)"

const usedUp = (since = STOPPED, detail: string | undefined = SENTENCE): AgentRuntimeState => ({
  phase: 'errored',
  since,
  workingMsTotal: 0,
  nativeSubagentCount: 0,
  error: { class: 'usage_limit', retryable: false, ...(detail ? { detail } : {}) },
})
const idle = (since: string): AgentRuntimeState => ({
  phase: 'idle',
  since,
  workingMsTotal: 0,
  nativeSubagentCount: 0,
})

const quota = (agent: AgentKind, usedPercent: number, homeId?: string) => ({
  agent,
  ...(homeId ? { homeId } : {}),
  status: 'ok' as const,
  windows: [
    {
      key: 'five_hour',
      label: '5-hour',
      usedPercent,
      resetsAt: new Date(Date.now() + 2 * HOUR).toISOString(),
      windowMinutes: 300,
    },
    {
      key: 'weekly',
      label: 'Weekly',
      usedPercent: 10,
      resetsAt: new Date(Date.now() + 90 * HOUR).toISOString(),
      windowMinutes: 10_080,
    },
  ],
  fetchedAt: new Date().toISOString(),
})

interface Options {
  /** What the machine says of Codex. */
  readonly codex?: { installed?: boolean; login?: 'in' | 'out' }
  readonly quotas?: ReturnType<typeof quota>[]
  /** The agent the session runs; Claude Code unless named. */
  readonly runs?: AgentKind
  /** The session runs on an API key, not on a plan. */
  readonly onKey?: boolean
  /** The machine owner turned Claude Code's own continue off. */
  readonly continueOff?: boolean
  /** Whether a park command ends; a test may hold it. */
  readonly holdPark?: boolean
}

async function fixture(options: Options = {}) {
  const store: SessionStore = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  const admin = await firstAdminMemberId(store)
  for (const [id, label, fingerprint] of [
    [OTHER_PLAN, 'Other plan', 'fp-other'],
    [SAME_ACCOUNT, 'The same account', 'fp-own'],
  ] as const) {
    await store.credentials.insert({
      id,
      ownerUserId: admin,
      label,
      type: 'anthropic.claude-login',
      identity: { fingerprint },
    })
  }
  const machineId = store.hostMachine!.id
  const daemon: ControlMessage[] = []
  const parks: Extract<ControlMessage, { type: 'machineCommand' }>[] = []
  const endPark = async (state: 'succeeded' | 'failed') => {
    await until(() => parks.length > 0, 'the park to reach the machine')
    for (const command of parks.splice(0)) {
      await reportToServer(reg, machineId, 'machineCommandResult', {
        epoch: command.epoch,
        id: command.id,
        ...(state === 'succeeded'
          ? { state, result: { wasRunning: true } }
          : { state, reason: 'its process did not end' }),
      } as never)
    }
  }
  const route = (frame: Parameters<typeof reg.gateway.routeDaemonFrame>[1]) =>
    void reg.gateway.routeDaemonFrame(machineId, frame)
  await attachHostDaemon(
    reg,
    (message) => {
      daemon.push(message)
      if (message.type === 'machineCommand' && message.kind === 'session.park') {
        parks.push(message)
        if (!options.holdPark) queueMicrotask(() => void endPark('succeeded'))
      }
      // A start asks for the folder's branch; unanswered, it waits out the query's timeout.
      if (message.type === 'machineQuery' && message.kind === 'git.read') {
        route({
          type: 'machineQueryAnswer',
          id: message.id,
          ok: true,
          answer: { ok: true, output: '' },
        })
      }
      if (message.type === 'spawn') {
        const { sessionId: id, agentKind, cwd } = message
        queueMicrotask(() =>
          route({
            type: 'bind',
            sessionId: id,
            cmd: agentKind,
            cwd,
            agentKind,
            geometry: { cols: 80, rows: 24 },
          }),
        )
      }
    },
    { repos: ['/r'], caps: [CAP_SESSION_ACCESS, CAP_MACHINE_COMMANDS_V1, CAP_MACHINE_QUERIES_V1] },
  )
  route({ type: 'machineCommandsReceived', databaseId: 'limit-fixture', epoch: 0, mark: 0 })
  await reportInventoryToServer(reg, machineId, {
    os: 'linux',
    arch: 'x64',
    tools: [],
    agents: [
      {
        kind: 'claude-code',
        installed: true,
        login: { state: 'in', identity: { fingerprint: 'fp-own' } },
        ...(options.continueOff ? { continuesAfterReset: false } : {}),
        logins: [{ homeId: OTHER_HOME, state: 'in', identity: { fingerprint: 'fp-other' } }],
      },
      {
        kind: 'codex',
        installed: options.codex?.installed ?? true,
        login: { state: options.codex?.login ?? 'in' },
      },
      { kind: 'grok', installed: false, login: { state: 'out' } },
    ],
    runtimeDrivers: [
      { harness: 'claude-code', id: 'claude-pty', family: 'terminal' },
      { harness: 'codex', id: 'codex-pty', family: 'terminal' },
    ],
  } as never)
  if (options.quotas) {
    await store.quotaHistory.saveReading(
      machineId,
      { agents: options.quotas, sampledAt: new Date().toISOString() },
      new Date().toISOString(),
    )
  }
  const restarts = scriptRestarts(reg)
  const key = options.onKey
    ? await store.credentials.insert({
        ownerUserId: admin,
        label: 'Claude key',
        type: 'anthropic.api-key',
      })
    : undefined
  if (key) await sealCredentialSecret(store, key, 'sk-FAKE-after-limit-0002', 0)
  const { sessionId } = await reg.live.sessions.createSession({
    agentKind: options.runs ?? 'claude-code',
    cwd: '/r',
    ownerUserId: admin,
    credentialId: key?.id ?? null,
  })
  await runStarted(reg, sessionId)
  await reg.gateway.routeDaemonFrame(machineId, {
    type: 'sessionResumeRef',
    sessionId,
    resume: { kind: 'claude-session', value: 'conv-1' },
  })
  await runEnded(reg, sessionId)
  const report = async (state: AgentRuntimeState) =>
    await reportToServer(reg, machineId, 'sessionAgentState', { sessionId, state })
  await report(usedUp())
  const as = () =>
    appRouter.createCaller({
      ...requestPartsOf(reg),
      repos: {} as never,
      capability: OPERATOR,
      principal: permissiveFixturePrincipal(SELF_HOSTED_WORKSPACE_ID, OPERATOR, {
        parentSessionOf: () => undefined,
      }),
    } as never)
  const kinds = createJobKinds()
  defineAfterLimitJob(kinds)
  /** What is still to be done for the session; a stop only remembered as settled is nothing. */
  const job = async () => {
    const row = await store.database.jobs.get(store.workspaceId, AFTER_LIMIT_JOB.kind, sessionId)
    return row?.payloadJson && JSON.parse(row.payloadJson).do === 'settled' ? undefined : row
  }
  let written = 0
  return {
    reg,
    store,
    admin,
    machineId,
    daemon,
    restarts,
    sessionId,
    report,
    /** The sent `continue` reaches the agent: it is queued a moment after the run. */
    arrived: async () => {
      await until(
        async () => (await store.sync.listQueuedMessages(sessionId)).length > 0,
        'the continue to be queued',
      )
      await store.sync.deleteQueuedMessagesForSession(sessionId)
    },
    /** The conversation as the machine reports it. */
    says: async (...items: Partial<TranscriptItem>[]) => {
      await store.chatItems.append(
        sessionId,
        items.map((item) => ({ id: `item-${++written}`, role: 'assistant', text: '', ...item })),
      )
    },
    endPark,
    parkEnded: async () =>
      await until(async () => {
        const park = await store.machineCommands.newestOfKindInPartition(
          `session:${sessionId}`,
          'session.park',
        )
        return park !== undefined && park.endedAt !== null
      }, 'the park to end'),
    job,
    as,
    offer: async () => await as().sessions.limitOffer({ sessionId }),
    choose: async (
      choice: Parameters<ReturnType<typeof as>['sessions']['continueAfterLimit']>[0]['choice'],
      stop = STOPPED,
    ) => await as().sessions.continueAfterLimit({ sessionId, stop, choice }),
    runJob: async () =>
      await runJobNow(store.database, kinds, {
        kind: AFTER_LIMIT_JOB.kind,
        workspace: store.workspaceId,
        key: sessionId,
        services: async () => reg.services,
      }),
    row: async () => (await store.sessions.getSession(sessionId))!,
    /** The `continue` of this stop on `credentialId`, as the server stored it. */
    continued: async (credentialId: CredentialId | null = null, stop = STOPPED) =>
      await store.messages.getMessage(continueId(sessionId, stop, credentialId)),
    launches: async () => {
      const targets = Array.from({ length: 8 }, (_, n) => ({
        kind: 'session',
        id: continuationId(sessionId, STOPPED, n),
      }))
      const live = await store.effects.liveOnTargets(targets)
      return await store.effects.getMany(live.map((l) => l.id))
    },
  }
}

const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  const deadline = Date.now() + 5_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('the offer', () => {
  it('names the other plan and the other agent with what is left, and the reset', async () => {
    const f = await fixture({
      quotas: [quota('claude-code', 100), quota('claude-code', 38, OTHER_HOME), quota('codex', 5)],
    })
    const offer = await f.offer()
    expect(offer).toMatchObject({
      stop: STOPPED,
      text: SENTENCE,
      canWait: true,
      credentials: [
        {
          agentKind: 'claude-code',
          credentialId: OTHER_PLAN,
          label: 'Other plan',
          quota: { remainingPercent: 62, window: '5-hour' },
        },
      ],
      // Codex's weekly window is the tighter one.
      agents: [
        {
          agentKind: 'codex',
          credentialId: null,
          quota: { remainingPercent: 90, window: 'Weekly' },
        },
      ],
    })
    // The provider's own time, not the machine's reading.
    expect(new Date(offer!.resetsAt!).getUTCMinutes()).toBe(0)
  })

  it('says nothing of a quota it does not know, and leaves out a plan known to be used up', async () => {
    const f = await fixture({ quotas: [quota('claude-code', 100, OTHER_HOME)] })
    const offer = await f.offer()
    expect(offer?.credentials).toEqual([])
    expect(offer?.agents).toEqual([{ agentKind: 'codex', credentialId: null }])
  })

  it('leaves out an agent that is not installed or not signed in', async () => {
    expect((await (await fixture({ codex: { login: 'out' } })).offer())?.agents).toEqual([])
    expect((await (await fixture({ codex: { installed: false } })).offer())?.agents).toEqual([])
  })

  it('offers an agent on a key where its own login is out', async () => {
    const f = await fixture({ codex: { login: 'out' } })
    const key = await f.store.credentials.insert({
      ownerUserId: f.admin,
      label: 'OpenAI key',
      type: 'openai.api-key',
    })
    await sealCredentialSecret(f.store, key, 'sk-FAKE-after-limit-0001', 0)
    expect((await f.offer())?.agents).toEqual([
      { agentKind: 'codex', credentialId: key.id, label: 'OpenAI key' },
    ])
  })

  it('leaves out a credential this person may not use', async () => {
    const f = await fixture()
    await f.store.credentials.insert({
      ownerUserId: asUserId('user:someone-else'),
      label: 'Not yours',
      type: 'anthropic.api-key',
    })
    expect((await f.offer())?.credentials.map((c) => c.label)).toEqual(['Other plan'])
  })

  it('records no credential refusal for what it leaves out', async () => {
    const f = await fixture()
    await f.offer()
    const refusals = (await f.store.settingsAudit.list(50)).filter(
      (e) => e.command === 'credentials.refuse',
    )
    expect(refusals).toEqual([])
  })

  it.each([
    ['an overload', { class: 'overloaded', retryable: true, detail: 'Overloaded' }],
    ['a short 429', { class: 'rate_limit', retryable: true, detail: '429 Too Many Requests' }],
    [
      'a server throttle',
      {
        class: 'rate_limit',
        retryable: true,
        detail: 'Server is temporarily limiting requests (not your usage limit)',
      },
    ],
  ])('is not made for %s', async (_name, error) => {
    const f = await fixture()
    await f.report({ ...usedUp(new Date().toISOString()), error })
    expect(await f.offer()).toBeNull()
  })

  it('without a time to wait for, only says what the provider said', async () => {
    const f = await fixture()
    const since = new Date().toISOString()
    await f.report(usedUp(since, "You've hit your usage limit. Try again at 8:42 PM."))
    const offer = await f.offer()
    expect(offer).toMatchObject({ canWait: false, text: expect.stringContaining('8:42 PM') })
    expect(offer).not.toHaveProperty('resetsAt')
    await expect(f.choose({ kind: 'wait' }, since)).rejects.toThrow(/not known/)
  })
})

describe('the offer’s reads', () => {
  it('are as many whatever the number of credentials', async () => {
    const f = await fixture({ quotas: [quota('codex', 5)] })
    // The stop itself makes a pending interaction, on a turn of its own.
    await until(
      async () => (await f.store.interactions.listOpen(f.sessionId)).length > 0,
      'the stop to be handled',
    )
    await quietBackgroundWork(f.reg)
    await settlePostCommitWork(f.store)
    const count = async () => {
      const { result, statements } = await countStatements(
        f.store,
        async () => await f.reg.services.afterLimit.offer(f.sessionId),
      )
      expect(result?.agents).toHaveLength(1)
      return statements
    }
    // 14 -> 15: the agent's state is a row of its own beside the session's.
    expect(await count()).toBe(15)
    for (let n = 0; n < 40; n++) {
      await f.store.credentials.insert({
        ownerUserId: f.admin,
        label: `Key ${n}`,
        type: 'anthropic.api-key',
      })
    }
    expect(await count()).toBe(15)
  })
})

describe('another credential', () => {
  it('switches the session and sends one continue behind the restart', async () => {
    const f = await fixture()
    await f.choose({ kind: 'credential', credentialId: OTHER_PLAN })
    expect((await f.row()).credentialId).toBe(OTHER_PLAN)
    await until(() => f.restarts.stops.length > 0, 'the restart')
    expect(f.restarts.stops).toEqual([f.sessionId])
    expect(await f.continued(OTHER_PLAN)).toMatchObject({ toId: f.sessionId, body: 'continue' })
    // The agent never changed.
    expect((await f.row()).agentKind).toBe('claude-code')
    expect(await f.launches()).toEqual([])
  })

  it('refuses a card left open from an earlier stop', async () => {
    const f = await fixture()
    await f.report(usedUp(new Date().toISOString()))
    await expect(
      f.choose({ kind: 'credential', credentialId: OTHER_PLAN }, STOPPED),
    ).rejects.toThrow(/no longer stopped/)
    expect((await f.row()).credentialId ?? null).toBeNull()
  })
})

describe('a Claude Code session waits without being asked', () => {
  const later = () => new Date(Date.now() + 1).toISOString()

  it('saves one continue with the stop, shows it, and sends it once', async () => {
    const f = await fixture()
    const { resetsAt, waitingUntil } = (await f.offer())!
    expect(Date.parse(waitingUntil!)).toBe(Date.parse(resetsAt!) + RESET_MARGIN_MS)
    expect((await f.job())?.dueAt).toBe(Date.parse(waitingUntil!))
    expect(await f.continued()).toBeNull()
    await f.runJob()
    expect(await f.continued()).toMatchObject({ toId: f.sessionId, body: 'continue' })
    expect(await f.job()).toBeUndefined()
    // The stop it was for, reported once more: nothing is sent again.
    await f.report({ ...usedUp(), workingMsTotal: 1 })
    expect(await f.job()).toBeUndefined()
  })

  it('stays cancelled when the same stop is reported again, and by another server process', async () => {
    const f = await fixture()
    await f.choose({ kind: 'cancel-wait' })
    await f.report({ ...usedUp(), workingMsTotal: 1 })
    const restarted = await SessionRegistry.create(f.store, undefined, { instanceId: 'default' })
    registries.push(restarted)
    await reportToServer(restarted, f.machineId, 'sessionAgentState', {
      sessionId: f.sessionId,
      state: { ...usedUp(), workingMsTotal: 2 },
    })
    expect(await f.job()).toBeUndefined()
    expect(await f.offer()).toMatchObject({ canWait: true })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    // A person can still ask for it.
    await f.choose({ kind: 'wait' })
    expect((await f.offer())?.waitingUntil).toBeDefined()
  })

  it('sends nothing when the person wrote first, and waits anew at the next stop', async () => {
    const f = await fixture()
    await f.report({ ...idle(later()), phase: 'working' })
    await f.runJob()
    expect(await f.continued()).toBeNull()
    const again = new Date(Date.now() + 2).toISOString()
    await f.report(usedUp(again))
    expect(await f.offer()).toMatchObject({ stop: again, waitingUntil: expect.any(String) })
  })

  it('saves nothing without a reset time, and does once the sentence gives it', async () => {
    const f = await fixture()
    const since = later()
    await f.report(usedUp(since, "You've hit your 5-hour limit"))
    expect(await f.offer()).toMatchObject({ canWait: false })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    await f.report(usedUp(since))
    expect((await f.offer())?.waitingUntil).toBeDefined()
  })

  const PROMPT = { role: 'user', text: 'continue' } as const
  const NOTICE = { text: SENTENCE }
  const at = (n: number) => new Date(Date.parse(STOPPED) + n * 1_000).toISOString()

  it('does not wait again when the continue met the limit with no work in between', async () => {
    const f = await fixture()
    await f.says({ text: 'Work from before the limit.' }, NOTICE)
    await f.runJob()
    expect(await f.continued()).not.toBeNull()
    await f.arrived()
    // A call that never ended and reasoning are no work either.
    await f.says(
      PROMPT,
      { role: 'thinking', text: 'Where was I?' },
      { role: 'tool', toolName: 'Bash' },
      NOTICE,
    )
    await f.report({ ...idle(at(1)), phase: 'working' })
    await f.report(usedUp(at(2), "You've hit your 5-hour limit"))
    await f.report(usedUp(at(2)))
    await f.runJob()
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    // Another server process decides the same from the rows.
    const restarted = await SessionRegistry.create(f.store, undefined, { instanceId: 'default' })
    registries.push(restarted)
    await reportToServer(restarted, f.machineId, 'sessionAgentState', {
      sessionId: f.sessionId,
      state: usedUp(at(3)),
    })
    expect(await f.job()).toBeUndefined()
    expect(await f.offer()).toMatchObject({ stop: at(3), canWait: true })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    // The button still works, and its continue counts the same.
    await f.choose({ kind: 'wait' }, at(3))
    await f.runJob()
    expect(await f.continued(null, at(3))).not.toBeNull()
    await f.says(PROMPT, NOTICE)
    await f.report(usedUp(at(4)))
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
  })

  it('waits after all when the work is saved a moment after the stop', async () => {
    const f = await fixture()
    await f.runJob()
    await f.arrived()
    await f.report(usedUp(at(1)))
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    // An open card is told when to read again: no record of the session will change.
    const { readAgainInMs } = (await f.offer())!
    expect(readAgainInMs).toBeGreaterThan(3_000)
    expect(readAgainInMs).toBeLessThanOrEqual(13_000)
    // It is looked at again soon, once.
    const due = async () =>
      (await f.store.database.jobs.get(f.store.workspaceId, AFTER_LIMIT_JOB.kind, f.sessionId))!
        .dueAt! - Date.now()
    expect(await due()).toBeLessThan(60_000)
    await f.says(PROMPT, { role: 'tool', toolName: 'Bash', toolResult: 'done' }, NOTICE)
    await f.runJob()
    const { resetsAt, waitingUntil } = (await f.offer())!
    expect(Date.parse(waitingUntil!)).toBe(Date.parse(resetsAt!) + RESET_MARGIN_MS)
    expect(await f.offer()).not.toHaveProperty('readAgainInMs')
    await f.runJob()
    expect(await f.continued(null, at(1))).toMatchObject({ body: 'continue' })
    // Nothing done this time: the second look keeps the note, without another look.
    await f.report(usedUp(at(2)))
    await f.runJob()
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    expect(await f.offer()).not.toHaveProperty('readAgainInMs')
    expect(await due()).toBeGreaterThan(24 * HOUR)
  })

  it('goes on over three resets while the session works in between', async () => {
    const f = await fixture()
    const work = [
      [{ role: 'tool', toolName: 'Bash', toolResult: '' }],
      [{ text: 'The first half is done.' }],
      [{ role: 'tool', toolName: 'Edit', toolResult: 'ok' }, { text: 'Next file.' }],
    ] as const
    let stop: string = STOPPED
    for (const [n, items] of work.entries()) {
      expect(await f.offer()).toMatchObject({ stop, waitingUntil: expect.any(String) })
      await f.runJob()
      expect(await f.continued(null, stop)).toMatchObject({ body: 'continue' })
      await f.arrived()
      await f.says(PROMPT, ...items, NOTICE)
      stop = at(n + 1)
      await f.report(usedUp(stop))
    }
    expect(await f.offer()).toMatchObject({ stop, waitingUntil: expect.any(String) })
    // The last one meets the limit at once: the chain ends.
    await f.runJob()
    await f.says(PROMPT, NOTICE)
    await f.report(usedUp(at(9)))
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
  })

  it('stays cancelled when the text of the same stop arrives later', async () => {
    const f = await fixture({ quotas: [quota('claude-code', 100)] })
    await f.report(usedUp(at(1), "You've hit your 5-hour limit"))
    // The reset is known from the machine's reading.
    expect((await f.offer())?.waitingUntil).toBeDefined()
    await f.choose({ kind: 'cancel-wait' }, at(1))
    await f.report(usedUp(at(1)))
    expect(await f.offer()).toMatchObject({ canWait: true })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    // The next stop is a new question.
    await f.report(usedUp(at(2)))
    expect((await f.offer())?.waitingUntil).toBeDefined()
  })

  it('leaves a chosen move alone when the text of the same stop arrives later', async () => {
    const f = await fixture({ holdPark: true })
    await f.report(usedUp(at(1), "You've hit your 5-hour limit"))
    const { sessionId: next } = await f.choose(
      { kind: 'agent', agentKind: 'codex', credentialId: null },
      at(1),
    )
    const chosen = await f.job()
    await waitByDefault(
      f.store,
      f.sessionId,
      newForm(usedUp(at(1), "You've hit your 5-hour limit")),
      newForm(usedUp(at(1))),
      Date.now(),
    )
    expect(await f.job()).toEqual(chosen)
    expect(await f.offer()).toMatchObject({ moving: true, movingTo: next })
    // Nor once the work went on in the new session.
    await f.endPark('succeeded')
    await f.parkEnded()
    await f.runJob()
    expect(await f.offer()).toMatchObject({ continuedIn: next })
    await waitByDefault(
      f.store,
      f.sessionId,
      newForm(usedUp(at(1), "You've hit your 5-hour limit")),
      newForm(usedUp(at(1))),
      Date.now(),
    )
    expect(await f.job()).toBeUndefined()
  })

  it('leaves a session alone that already went on with another credential', async () => {
    const f = await fixture()
    await f.choose({ kind: 'credential', credentialId: OTHER_PLAN })
    await waitByDefault(
      f.store,
      f.sessionId,
      newForm(usedUp(STOPPED, "You've hit your 5-hour limit")),
      newForm(usedUp()),
      Date.now(),
    )
    expect(await f.job()).toBeUndefined()
  })

  it('leaves a reset more than a day away to the person', async () => {
    const f = await fixture()
    const day = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      month: 'short',
      day: 'numeric',
    }).format(Date.now() + 72 * HOUR)
    const sentence = `You've hit your weekly limit · resets ${day} at 9:43am (America/New_York)`
    await f.report(usedUp(later(), sentence))
    expect(await f.offer()).toMatchObject({ canWait: true })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
  })

  it.each([
    ['another agent', { runs: 'codex' as const }],
    ['a session on an API key', { onKey: true }],
    ['a machine whose owner turned it off in Claude Code', { continueOff: true }],
  ])('does not for %s, where the button stays', async (_name, options) => {
    const f = await fixture(options)
    expect(await f.offer()).toMatchObject({ canWait: true })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
    await f.choose({ kind: 'wait' })
    expect((await f.offer())?.waitingUntil).toBeDefined()
  })
})

describe('waiting for the reset', () => {
  it('saves one continue, shows it, and sends it once', async () => {
    const f = await fixture()
    await f.choose({ kind: 'cancel-wait' })
    const { resetsAt } = (await f.offer())!
    const { waitingUntil } = await f.choose({ kind: 'wait' })
    expect(Date.parse(waitingUntil!)).toBe(Date.parse(resetsAt!) + RESET_MARGIN_MS)
    expect((await f.offer())?.waitingUntil).toBe(waitingUntil)
    expect((await f.job())?.dueAt).toBe(Date.parse(waitingUntil!))
    expect(await f.continued()).toBeNull()

    await f.runJob()
    expect(await f.continued()).toMatchObject({ toId: f.sessionId, body: 'continue' })
    expect(await f.job()).toBeUndefined()
    // Still used up at the reset: a new stop, a new offer, and the button.
    const again = new Date().toISOString()
    await f.report(usedUp(again))
    expect(await f.offer()).toMatchObject({ stop: again, canWait: true })
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
  })

  it('can be taken back', async () => {
    const f = await fixture()
    await f.choose({ kind: 'wait' })
    await f.choose({ kind: 'cancel-wait' })
    expect(await f.job()).toBeUndefined()
    expect(await f.offer()).not.toHaveProperty('waitingUntil')
  })

  it('sends nothing once the session went on', async () => {
    const f = await fixture()
    await f.choose({ kind: 'wait' })
    await f.report(idle(new Date().toISOString()))
    await f.runJob()
    expect(await f.continued()).toBeNull()
    expect(await f.job()).toBeUndefined()
  })

  it('sends nothing to a session the person parked', async () => {
    const f = await fixture()
    await f.choose({ kind: 'wait' })
    await f.as().sessions.hibernate({ sessionId: f.sessionId })
    await f.runJob()
    expect(await f.continued()).toBeNull()
    expect((await f.row()).status).toBe('hibernated')
  })

  it('survives the machine parking the idle session, and wakes it', async () => {
    const f = await fixture()
    await f.choose({ kind: 'wait' })
    await reportToServer(f.reg, f.machineId, 'sessionEnded', {
      sessionId: f.sessionId,
      end: { kind: 'parked', because: 'count' },
    })
    expect((await f.row()).status).toBe('hibernated')
    expect((await f.offer())?.waitingUntil).toBeDefined()
    await f.runJob()
    expect(await f.continued()).toMatchObject({ toId: f.sessionId, lifecycle: 'wake' })
  })

  it('sends nothing on another credential than the one that waits', async () => {
    const f = await fixture()
    await f.choose({ kind: 'wait' })
    await f.choose({ kind: 'credential', credentialId: OTHER_PLAN })
    expect(await f.job()).toBeUndefined()
  })
})

describe('another agent', () => {
  it('starts the new session only after the old one’s process has ended', async () => {
    const f = await fixture({ holdPark: true })
    const { sessionId: next } = await f.choose({
      kind: 'agent',
      agentKind: 'codex',
      credentialId: null,
    })
    expect(next).toBe(continuationId(f.sessionId, STOPPED, 0))
    expect((await f.row()).status).toBe('hibernated')
    expect(await f.offer()).toMatchObject({ moving: true, movingTo: next })
    await f.runJob()
    expect(await f.launches()).toEqual([])
    expect(await f.job()).toBeDefined()

    await f.endPark('succeeded')
    await f.parkEnded()
    // The park's end made it due at once.
    expect((await f.job())!.dueAt!).toBeLessThanOrEqual(Date.now())
    await f.runJob()
    const [launch] = await f.launches()
    expect(launch).toMatchObject({
      kind: 'session.launch',
      target: { kind: 'session', id: next },
      createdBy: f.admin,
      input: {
        agentKind: 'codex',
        cwd: '/r',
        machineId: f.machineId,
        initialPrompt: expect.stringContaining(f.sessionId),
        spawnAgent: { ownerUserId: f.admin, credentialId: null },
      },
    })
    expect(await f.offer()).toMatchObject({ continuedIn: next })
    // The old session keeps its agent and its conversation.
    expect(await f.row()).toMatchObject({ agentKind: 'claude-code', resumeValue: 'conv-1' })
  })

  it('answers a second click with the same session', async () => {
    const f = await fixture()
    const choice = { kind: 'agent', agentKind: 'codex', credentialId: null } as const
    const first = await f.choose(choice)
    await f.parkEnded()
    await f.runJob()
    expect(await f.choose(choice)).toEqual(first)
    expect(await f.launches()).toHaveLength(1)
  })

  it('starts nothing when the old process could not be ended, and offers again', async () => {
    const f = await fixture({ holdPark: true })
    await f.choose({ kind: 'agent', agentKind: 'codex', credentialId: null })
    await f.endPark('failed')
    await f.parkEnded()
    await f.runJob()
    expect(await f.launches()).toEqual([])
    const offer = await f.offer()
    expect(offer?.agents).toHaveLength(1)
    expect(offer).not.toHaveProperty('moving')
  })

  it('offers again when the new session’s start failed, under a new id', async () => {
    const f = await fixture()
    await f.choose({ kind: 'agent', agentKind: 'codex', credentialId: null })
    await f.parkEnded()
    await f.runJob()
    const [launch] = await f.launches()
    const scope = fixtureWriteScope()
    await f.store.effects.claim(scope, launch!.id, Date.now())
    await f.store.effects.settle(
      scope,
      launch!.id,
      'failed',
      { error: { code: 'spawn-failed', message: 'codex did not start' } },
      Date.now(),
    )
    expect(await f.offer()).not.toHaveProperty('continuedIn')
    const { sessionId } = await f.choose({ kind: 'agent', agentKind: 'codex', credentialId: null })
    expect(sessionId).toBe(continuationId(f.sessionId, STOPPED, 1))
  })

  // What a missing program or a refused key looks like: it exits, and no start is marked failed.
  it('offers again when the new session exited without ever having a conversation', async () => {
    const f = await fixture()
    const { sessionId: first } = await f.choose({
      kind: 'agent',
      agentKind: 'codex',
      credentialId: null,
    })
    await f.parkEnded()
    await f.runJob()
    // The launch record starts it.
    await until(
      async () => (await f.store.sessions.getSession(first!))?.status === 'live',
      'the start',
    )
    expect(await f.offer()).toMatchObject({ continuedIn: first })
    await f.reg.gateway.routeDaemonFrame(f.machineId, {
      type: 'agentExit',
      sessionId: first!,
      code: 1,
    })
    await until(
      async () => (await f.store.sessions.getSession(first!))?.status === 'exited',
      'the exit',
    )
    const offer = await f.offer()
    expect(offer).not.toHaveProperty('continuedIn')
    expect(offer?.agents).toHaveLength(1)
    const again = await f.choose({ kind: 'agent', agentKind: 'codex', credentialId: null })
    expect(again.sessionId).toBe(continuationId(f.sessionId, STOPPED, 1))
  })

  it('refuses an agent that is not there, and changes nothing', async () => {
    const f = await fixture()
    await expect(
      f.choose({ kind: 'agent', agentKind: 'grok', credentialId: null }),
    ).rejects.toThrow(/not installed/)
    expect((await f.row()).status).toBe('live')
    expect((await f.offer())?.waitingUntil).toBeDefined()
  })

  it('keeps the wait when the session could not be parked', async () => {
    const f = await fixture()
    const before = (await f.offer())!.waitingUntil
    expect(before).toBeDefined()
    const row = await f.row()
    await expect(
      chooseAfterLimit(
        {
          store: f.store,
          now: Date.now,
          desire: async () => ({ ok: false, reason: 'the machine is away' }) as never,
          switchCredential: async () => undefined,
          sendContinue: async () => undefined,
        },
        {
          sessionId: f.sessionId,
          stop: STOPPED,
          choice: { kind: 'agent', agentKind: 'codex', credentialId: null },
        },
        row.ownerUserId as never,
      ),
    ).rejects.toThrow(/could not be stopped/)
    expect((await f.offer())?.waitingUntil).toBe(before)
  })
})
