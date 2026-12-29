/**
 * GOING ON WITH ANOTHER AGENT OR MODEL FROM THE COMPOSER (POD-127): the `session.switch-agent`
 * effect through the sync write entry, against a fake daemon that plays both agents.
 */
import {
  type AgentRuntimeState,
  asMutationId,
  asSessionId,
  asUserId,
  firstAdminMemberId,
  type SessionId,
  type TranscriptItem,
} from '@podium/model'
import { CAP_MACHINE_QUERIES_V1, CAP_SESSION_ACCESS } from '@podium/protocol'
import { CAP_MACHINE_COMMANDS_V1, type ControlMessage } from '@podium/protocol/daemon'
import { afterEach, describe, expect, it } from 'vitest'
import { userCommandPrincipal } from './command-principal'
import { SessionRegistry } from './live/relay'
import { reportInventoryToServer } from './test-support/daemon-inventory'
import { attachHostDaemon } from './test-support/host-daemon'
import { reportToServer } from './test-support/machine-reports'
import { openTestStore } from './test-support/open-test-store'
import { runEnded, runStarted } from './test-support/session-run'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const NEXT = asSessionId('5b0f6a52-4c1e-4d4e-9a55-0d6b8f0c1a27')
const MESSAGE = 'msg_1b0f6a52-4c1e-4d4e-9a55-0d6b8f0c1a27'

const phase = (name: 'idle' | 'working'): AgentRuntimeState => ({
  phase: name,
  since: new Date().toISOString(),
  workingMsTotal: 0,
  nativeSubagentCount: 0,
})

const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  const deadline = Date.now() + 5_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function fixture(options: { codex?: boolean; parkFails?: boolean } = {}) {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  const admin = await firstAdminMemberId(store)
  const machineId = store.hostMachine!.id
  const daemon: ControlMessage[] = []
  const route = (frame: Parameters<typeof reg.gateway.routeDaemonFrame>[1]) =>
    void reg.gateway.routeDaemonFrame(machineId, frame)
  await attachHostDaemon(
    reg,
    (message) => {
      daemon.push(message)
      if (message.type === 'machineCommand' && message.kind === 'session.park') {
        queueMicrotask(
          () =>
            void reportToServer(reg, machineId, 'machineCommandResult', {
              epoch: message.epoch,
              id: message.id,
              ...(options.parkFails
                ? { state: 'failed', reason: 'its process did not end' }
                : { state: 'succeeded', result: { wasRunning: true } }),
            } as never),
        )
      }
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
  route({ type: 'machineCommandsReceived', databaseId: 'switch-fixture', epoch: 0, mark: 0 })
  await reportInventoryToServer(reg, machineId, {
    os: 'linux',
    arch: 'x64',
    tools: [],
    agents: [
      { kind: 'claude-code', installed: true, login: { state: 'in' } },
      { kind: 'codex', installed: options.codex ?? true, login: { state: 'in' } },
    ],
    runtimeDrivers: [
      { harness: 'claude-code', id: 'claude-pty', family: 'terminal' },
      { harness: 'codex', id: 'codex-pty', family: 'terminal' },
    ],
  } as never)
  const { sessionId } = await reg.live.sessions.createSession({
    agentKind: 'claude-code',
    cwd: '/r',
    ownerUserId: admin,
    credentialId: null,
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
  await report(phase('idle'))
  const says = async (id: SessionId, ...items: Partial<TranscriptItem>[]) =>
    await store.chatItems.append(
      id,
      items.map((item, n) => ({ id: `${id}-${n}`, role: 'assistant', text: '', ...item })),
    )
  await says(
    sessionId,
    { role: 'user', text: 'Fix the login page' },
    { role: 'assistant', text: 'The form now validates.' },
  )
  let count = 0
  const principal = userCommandPrincipal(store.workspaceId, asUserId(admin), 'admin')
  return {
    reg,
    store,
    admin,
    daemon,
    sessionId,
    report,
    says,
    row: async (id: SessionId = sessionId) => await store.sessions.getSession(id),
    /** Ask for the switch as the composer does; the reply and the record's id. */
    ask: async (input: Record<string, unknown> = {}) => {
      const id = `eff_0000000${++count}-0000-4000-8000-000000000127`
      const reply = await reg.services.syncWrite.submit(
        {
          mutationId: asMutationId(`mut_switch_${count}`),
          command: 'effects.create',
          version: 1,
          input: {
            id,
            kind: 'session.switch-agent',
            target: { kind: 'session', id: sessionId },
            input: {
              agentKind: 'codex',
              text: 'Now add the tests',
              messageId: MESSAGE,
              newSessionId: NEXT,
              ...input,
            },
          },
        },
        principal,
        'trpc',
      )
      return { id, reply }
    },
    settled: async (id: string) => await reg.services.effects.awaitSettled(id, 10_000),
    read: async (id: SessionId, limit = 50) =>
      await reg.services.transcripts.read(
        { sessionId: id, direction: 'before', limit },
        { kind: 'user', id: asUserId(admin) },
        { positions: true, thread: true },
      ),
  }
}

describe('another agent', () => {
  it('goes on in a linked session with the message as its first turn, and one thread', async () => {
    const f = await fixture()
    const { id, reply } = await f.ask({ model: 'gpt-5' })
    expect(reply.outcome).toBe('applied')
    expect(await f.settled(id)).toMatchObject({
      status: 'succeeded',
      result: { sessionId: NEXT },
    })
    expect(await f.row(NEXT)).toMatchObject({
      agentKind: 'codex',
      cwd: '/r',
      model: 'gpt-5',
      continuesSessionId: f.sessionId,
    })
    // One session to write in: the old one is archived, with its conversation kept.
    expect(await f.row()).toMatchObject({
      agentKind: 'claude-code',
      archived: true,
      resumeValue: 'conv-1',
    })
    const message = await f.store.messages.getMessage(MESSAGE)
    // The person's words stay theirs; what the new agent must know is their context.
    expect(message).toMatchObject({ body: 'Now add the tests', deliveredTo: NEXT })
    expect(message?.context).toContain('[user] Fix the login page')
    expect(message?.context).toContain('[assistant] The form now validates.')

    await f.says(NEXT, { role: 'user', text: 'Now add the tests' })
    expect((await f.read(NEXT)).items.map((item) => item.text)).toEqual([
      'Fix the login page',
      'The form now validates.',
      'Continued with Codex',
      'Now add the tests',
    ])
  })

  it('waits for the turn in progress, then switches', async () => {
    const f = await fixture()
    await f.report(phase('working'))
    const { id } = await f.ask()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((await f.store.effects.get(id))?.status).toBe('pending')
    expect((await f.row())?.status).toBe('live')
    await f.report(phase('idle'))
    expect((await f.settled(id))?.status).toBe('succeeded')
  })

  it('refuses an agent that is not installed, and leaves the running one alone', async () => {
    const f = await fixture({ codex: false })
    const { id } = await f.ask()
    expect(await f.settled(id)).toMatchObject({
      status: 'failed',
      error: { message: 'That agent is not installed on this machine.' },
    })
    expect(await f.row()).toMatchObject({ status: 'live', archived: false })
    expect(await f.store.messages.getMessage(MESSAGE)).toBeNull()
  })

  it('starts nothing while the old process may still run', async () => {
    const f = await fixture({ parkFails: true })
    const { id } = await f.ask()
    expect((await f.settled(id))?.status).toBe('failed')
    expect(await f.row(NEXT)).toBeUndefined()
    expect(await f.row()).toMatchObject({ archived: false })
  })
})

describe('another model of the same agent', () => {
  it('parks the session and wakes the same conversation with the message', async () => {
    const f = await fixture()
    const { id, reply } = await f.ask({ agentKind: 'claude-code', model: 'opus' })
    expect(reply.outcome).toBe('applied')
    const end = await f.settled(id)
    expect(end?.error).toBeUndefined()
    expect(end).toMatchObject({
      status: 'succeeded',
      result: { sessionId: f.sessionId },
    })
    await until(async () => (await f.row())?.status !== 'hibernated', 'the session to wake')
    expect(await f.row()).toMatchObject({ archived: false, resumeValue: 'conv-1' })
    expect(await f.row(NEXT)).toBeUndefined()
    expect(await f.store.messages.getMessage(MESSAGE)).toMatchObject({ body: 'Now add the tests' })
  })

  it('refuses a switch that changes nothing', async () => {
    const f = await fixture()
    expect((await f.ask({ agentKind: 'claude-code' })).reply).toMatchObject({
      outcome: 'rejected',
      refusal: { kind: 'invalid' },
    })
  })
})
