/**
 * AWAY MODE ON REAL ROWS (POD-121, POD-154): a server with a fake daemon, the `away.watch` job run
 * by hand, and an agent's calls sent through the relay as its CLI sends them.
 */
import { randomUUID } from 'node:crypto'
import {
  type AgentRuntimeState,
  asSessionId,
  firstAdminMemberId,
  type SessionId,
  type UserId,
} from '@podium/model'
import {
  CAP_MACHINE_QUERIES_V1,
  CAP_SESSION_ACCESS,
  type InteractionAskSpec,
} from '@podium/protocol'
import { CAP_MACHINE_COMMANDS_V1, type ControlMessage } from '@podium/protocol/daemon'
import type { WriteScope } from '@podium/sync'
import { vi } from 'vitest'
import { SessionRegistry } from '../live/relay'
import { AWAY_WATCH_JOB, type AwayWatch, watchWhileAway } from '../modules/away/away-mode'
import { defineAwayWatchJob } from '../modules/away/job'
import { createJobKinds, jobKinds } from '../modules/jobs/kinds'
import { scheduleJob } from '../modules/jobs/schedule'
import '../modules/overseer/reactions'
import { userCommandPrincipal } from '../command-principal'
import { envelope } from '../modules/sync-write/outbox-test-support'
import { reportInventoryToServer } from './daemon-inventory'
import { attachHostDaemon } from './host-daemon'
import { runJobNow } from './jobs'
import { seedLegacyKeyCredential } from './legacy-key-credential'
import { reportToServer } from './machine-reports'
import { openTestStore } from './open-test-store'
import { seedSessionRow } from './session-row-seed'
import { runStarted } from './session-run'

type RelayReply = Extract<ControlMessage, { type: 'agentRelayResult' }>

const registries: SessionRegistry[] = []
export async function disposeAwayFixtures(): Promise<void> {
  for (const r of registries.splice(0)) await r.dispose()
}

export const LONG_AGO = new Date(Date.now() - 10 * 60_000).toISOString()
export const state = (phase: AgentRuntimeState['phase'], since = LONG_AGO): AgentRuntimeState => ({
  phase,
  since,
  workingMsTotal: 0,
  nativeSubagentCount: 0,
})

const QUESTION = {
  kind: 'question',
  payload: {
    v: 1,
    questions: [
      {
        question: 'Which store?',
        multiSelect: false,
        previewLayout: false,
        options: [{ label: 'Redis' }, { label: 'Postgres (Recommended)' }],
      },
    ],
  },
}
/** A tool permission for one shell command. */
export const permission = (inputSummary: string) => ({
  kind: 'permission',
  payload: { v: 1, toolName: 'Bash', inputSummary, canAlwaysAllow: true },
})

export async function awayFixture(
  /** What the fake daemon is sent, for a test that plays more of a daemon. */
  received: (message: ControlMessage) => void = () => {},
) {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, {
    instanceId: 'default',
    // A test that moves the clock moves the server's too.
    now: () => Date.now(),
  })
  registries.push(reg)
  const me = await firstAdminMemberId(store)
  const machineId = store.hostMachine!.id
  const route = (frame: Parameters<typeof reg.gateway.routeDaemonFrame>[1]) =>
    void reg.gateway.routeDaemonFrame(machineId, frame)
  const replies = new Map<string, RelayReply>()
  /** What a test's own machine does with a frame, besides what this one answers. */
  const machine: { takes?: (message: ControlMessage) => void } = {}
  const answered = (message: ControlMessage) => {
    received(message)
    if (message.type === 'agentRelayResult') replies.set(message.requestId, message)
    // A start asks for the folder's branch; unanswered, it waits out the query's timeout.
    if (message.type === 'machineQuery' && message.kind === 'git.read')
      route({
        type: 'machineQueryAnswer',
        id: message.id,
        ok: true,
        answer: { ok: true, output: '' },
      })
    if (message.type === 'spawn') {
      const { sessionId, agentKind, cwd } = message
      queueMicrotask(() =>
        route({
          type: 'bind',
          sessionId,
          cmd: agentKind,
          cwd,
          agentKind,
          geometry: { cols: 80, rows: 24 },
        }),
      )
    }
  }
  await attachHostDaemon(reg, answered, {
    repos: ['/r'],
    caps: [CAP_SESSION_ACCESS, CAP_MACHINE_COMMANDS_V1, CAP_MACHINE_QUERIES_V1],
  })
  await reportInventoryToServer(reg, machineId, {
    os: 'linux',
    arch: 'x64',
    tools: [],
    agents: [{ kind: 'claude-code', installed: true, login: { state: 'in' } }],
    runtimeDrivers: [{ harness: 'claude-code', id: 'claude-pty', family: 'terminal' }],
  } as never)
  await store.repos.addRepo('/r', machineId)
  const kinds = createJobKinds()
  defineAwayWatchJob(kinds)
  /** A synced row is written in a change-log commit, as the server writes it. */
  const commit = async <T>(write: (scope: WriteScope) => Promise<T>) =>
    await reg.services.away.writer.commit({ write })
  const prefer = async (key: string, value: unknown) =>
    await commit(
      async () =>
        await store.settings.userPreferences.set(me, key, value, new Date().toISOString()),
    )
  const save = async (enabled: boolean) => await prefer('away.enabled', enabled)
  const away = async (enabled: boolean) => {
    await save(enabled)
    await store.transact(async () => await watchWhileAway(store, me))
  }
  const job = async () => await store.database.jobs.get(store.workspaceId, AWAY_WATCH_JOB.kind, me)
  /** One call of an agent, through the daemon's relay as the CLI makes it. */
  const relay = async (
    sessionId: SessionId,
    router: string,
    proc: string,
    input: unknown,
    outsideScope = false,
  ) => {
    const requestId = randomUUID()
    route({
      type: 'agentRelayRequest',
      requestId,
      sessionId,
      router,
      proc,
      input,
      ...(outsideScope ? { outsideScope } : {}),
    })
    return await vi.waitFor(
      () => {
        const reply = replies.get(requestId)
        if (!reply) throw new Error(`no reply to ${router}.${proc}`)
        return reply
      },
      { timeout: 5_000, interval: 5 },
    )
  }
  const run = async () => await store.overseer.openRun(me)
  return {
    reg,
    store,
    me,
    machineId,
    machine,
    commit,
    relay,
    /** A command as an agent's CLI submits it. */
    submit: async (sessionId: SessionId, command: string, input: unknown, outsideScope = false) =>
      await relay(
        sessionId,
        'sync',
        'submit',
        envelope(command, input, `mut_${randomUUID()}`),
        outsideScope,
      ),
    /** A command as the person's own app submits it. */
    submitAsPerson: async (command: string, input: unknown, user: UserId = me) =>
      await reg.services.syncWrite.submit(
        envelope(command, input, `mut_${randomUUID()}`),
        userCommandPrincipal(store.workspaceId, user, 'admin'),
        'trpc',
      ),
    /** Run the overseer's own reactions that are due (`modules/overseer/reactions.ts`). */
    react: async () => {
      for (const kind of ['reaction.overseer.started', 'reaction.overseer.blocked'])
        for (const row of await store.database.jobs.ofKind(store.workspaceId, kind)) {
          const ran = await runJobNow(store.database, jobKinds, {
            kind,
            workspace: store.workspaceId,
            key: row.key,
            services: async () => reg.services,
          })
          if (ran?.error) throw ran.error
        }
    },
    run,
    /** The open run's overseer, once its session runs. */
    overseer: async (): Promise<SessionId> => {
      const sessionId = (await run())!.sessionId!
      await runStarted(reg, sessionId)
      return sessionId
    },
    /** An open run whose session has no row yet: its start is on the way. */
    starting: async () => {
      const at = new Date().toISOString()
      const late = asSessionId(randomUUID())
      const opened = await store.overseer.openOrGetRun(me, at)
      const started = await commit(
        async () => await store.overseer.startSession(opened.id, late, at),
      )
      if (!started) throw new Error('the run starts nothing')
      return { run: opened, late }
    },
    /** The row of a session that was starting. */
    appears: async (sessionId: SessionId) => {
      const [like] = await store.sessions.sessionsWithStatuses(['live', 'starting'])
      const now = new Date().toISOString()
      await commit(
        async (scope) =>
          await seedSessionRow(store, scope, {
            ...like!,
            id: sessionId,
            role: 'overseer',
            status: 'live',
            createdAt: now,
            lastActiveAt: now,
          }),
      )
    },
    /** The run's log, oldest first. */
    log: async () => await store.overseer.entries((await run())!),
    /** The process of a session ends by itself. */
    exits: async (sessionId: SessionId) => {
      route({ type: 'agentExit', sessionId, code: 1 })
      await vi.waitFor(async () => {
        if ((await store.sessions.getSession(sessionId))?.status !== 'exited')
          throw new Error(`${sessionId} still runs`)
      })
    },
    /** The start that the look recorded for a session. */
    launchInput: async (sessionId: SessionId) => {
      const on = await store.effects.liveOnTargets([{ kind: 'session', id: sessionId }])
      const [record] = await store.effects.getMany(on.map((e) => e.id))
      return record!.input as {
        initialPrompt: string
        issueId?: string
        spawnAgent: Record<string, unknown>
      }
    },
    save,
    prefer,
    away,
    job,
    knows: async (payload: AwayWatch) =>
      await scheduleJob(store.database, AWAY_WATCH_JOB, {
        workspaceId: store.workspaceId,
        key: me,
        payload,
      }),
    known: async () => JSON.parse((await job())!.payloadJson!) as AwayWatch,
    look: async () =>
      await runJobNow(store.database, kinds, {
        kind: AWAY_WATCH_JOB.kind,
        workspace: store.workspaceId,
        key: me,
        services: async () => reg.services,
      }),
    session: async (
      phase: AgentRuntimeState['phase'] = 'working',
      onTask = false,
      ownerUserId: UserId = me,
    ) => {
      const issue = onTask
        ? await reg.services.issues.crud.create(reg.services.away.writer, {
            repoPath: '/r',
            title: 'Unfinished',
            startNow: false,
            ownerUserId,
          } as never)
        : undefined
      if (issue)
        await reg.services.issues.crud.update(reg.services.away.writer, issue.id, {
          stage: 'in_progress',
        })
      // The machine's own logins are its keeper's: another member starts with a key of theirs.
      const credentialId =
        ownerUserId === me
          ? undefined
          : await seedLegacyKeyCredential(store, {
              owner: ownerUserId,
              accountKey: 'managed:anthropic',
              type: 'anthropic.api-key',
              secret: 'not-a-real-key',
              sentTo: [machineId],
            })
      const { sessionId } = await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/r',
        ownerUserId,
        ...(credentialId ? { credentialId } : {}),
        ...(issue ? { issueId: issue.id } : {}),
      })
      await runStarted(reg, sessionId)
      await reportToServer(reg, machineId, 'sessionAgentState', { sessionId, state: state(phase) })
      return sessionId
    },
    /** An open prompt; a question with a recommended option unless another is given. */
    ask: async (
      sessionId: SessionId,
      id = 'ixn_1',
      spec: { kind: string; payload: Record<string, unknown> } = QUESTION,
      answerable: 'structured' | 'keystroke-emulated' = 'structured',
    ) => {
      await commit(
        async () =>
          await store.interactions.insert({
            id,
            sessionId,
            ...(spec as Pick<InteractionAskSpec, 'kind' | 'payload'>),
            source: 'protocol',
            answerable,
            fingerprint: `runtime:${id}`,
            askedAt: LONG_AGO,
          }),
      )
    },
    /** An offer to merge, or another. */
    offer: async (
      sessionId: SessionId,
      actions: { label: string; prompt: string; input?: true }[] = [
        { label: 'Send back', prompt: 'Change:', input: true },
        { label: 'Merge', prompt: 'Merge it now' },
      ],
    ) =>
      await commit(
        async (scope) =>
          await store.sessions.setOffer(scope, sessionId, {
            message: 'Login screen ready to merge',
            actions,
            createdAt: LONG_AGO,
          }),
      ),
    /** A command monitor's request for approval (POD-161). */
    monitorCommand: async (sessionId: SessionId) =>
      await reg.services.approvals.requestMonitorCommand(
        {
          kind: 'monitor-command',
          userId: me,
          machineId,
          machineName: 'box',
          folder: '/r',
          command: 'make check',
          everyMs: 60_000,
        },
        sessionId,
        reg.services.away.writer,
      ),
    answers: async (sessionId: SessionId) => {
      const on = await store.effects.liveOnTargets([{ kind: 'session', id: sessionId }])
      return (await store.effects.getMany(on.map((e) => e.id))).filter(
        (e) => e.kind === 'session.answer',
      )
    },
    mail: async (sessionId: SessionId) =>
      (await store.messages.listMessagesFor({ kind: 'session', id: sessionId })).filter(
        (m) => m.fromName === 'away-mode',
      ),
  }
}
