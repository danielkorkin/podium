/**
 * AWAY MODE (POD-121) on real rows: the `away.watch` job run by hand against a server with a fake
 * daemon. Whether an answer reaches a harness is `modules/interactions`' own test.
 */
import { randomUUID } from 'node:crypto'
import {
  type AgentRuntimeState,
  asSessionId,
  firstAdminMemberId,
  type SessionId,
  type SessionMeta,
} from '@podium/model'
import { CAP_MACHINE_QUERIES_V1, CAP_SESSION_ACCESS } from '@podium/protocol'
import { CAP_MACHINE_COMMANDS_V1, type ControlMessage } from '@podium/protocol/daemon'
import type { WriteScope } from '@podium/sync'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionRegistry } from './live/relay'
import {
  AWAY_WATCH_JOB,
  type AwayWatch,
  dueReports,
  IDLE_AFTER_MS,
  REPEAT_AFTER_MS,
  REPORT_GAP_MS,
  RETURNED_BODY,
  stoppedWithWorkLeft,
  watchWhileAway,
} from './modules/away/away-mode'
import { defineAwayWatchJob } from './modules/away/job'
import { createJobKinds } from './modules/jobs/kinds'
import { scheduleJob } from './modules/jobs/schedule'
import type { SessionRow } from './store'
import { reportInventoryToServer } from './test-support/daemon-inventory'
import { attachHostDaemon } from './test-support/host-daemon'
import { runJobNow } from './test-support/jobs'
import { reportToServer } from './test-support/machine-reports'
import { openTestStore } from './test-support/open-test-store'
import { expectReactionsSettle, scheduledReactions } from './test-support/reactions'
import { runStarted } from './test-support/session-run'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const LONG_AGO = new Date(Date.now() - 10 * 60_000).toISOString()
const state = (phase: AgentRuntimeState['phase'], since = LONG_AGO): AgentRuntimeState => ({
  phase,
  since,
  workingMsTotal: 0,
  nativeSubagentCount: 0,
})

async function fixture() {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  const me = await firstAdminMemberId(store)
  const machineId = store.hostMachine!.id
  const route = (frame: Parameters<typeof reg.gateway.routeDaemonFrame>[1]) =>
    void reg.gateway.routeDaemonFrame(machineId, frame)
  const answered = (message: ControlMessage) => {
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
  const save = async (enabled: boolean) =>
    await commit(
      async () =>
        await store.settings.userPreferences.set(
          me,
          'away.enabled',
          enabled,
          new Date().toISOString(),
        ),
    )
  const away = async (enabled: boolean) => {
    await save(enabled)
    await store.transact(async () => await watchWhileAway(store, me))
  }
  const job = async () => await store.database.jobs.get(store.workspaceId, AWAY_WATCH_JOB.kind, me)
  return {
    store,
    me,
    save,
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
    session: async (phase: AgentRuntimeState['phase'] = 'working', onTask = false) => {
      const issue = onTask
        ? await reg.services.issues.crud.create(reg.services.away.writer, {
            repoPath: '/r',
            title: 'Unfinished',
            startNow: false,
            ownerUserId: me,
          } as never)
        : undefined
      if (issue)
        await reg.services.issues.crud.update(reg.services.away.writer, issue.id, {
          stage: 'in_progress',
        })
      const { sessionId } = await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/r',
        ownerUserId: me,
        ...(issue ? { issueId: issue.id } : {}),
      })
      await runStarted(reg, sessionId)
      await reportToServer(reg, machineId, 'sessionAgentState', { sessionId, state: state(phase) })
      return sessionId
    },
    ask: async (sessionId: SessionId, id = 'ixn_1') => {
      await commit(
        async () =>
          await store.interactions.insert({
            id,
            sessionId,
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
            source: 'protocol',
            answerable: 'structured',
            fingerprint: `runtime:${id}`,
            askedAt: LONG_AGO,
          }),
      )
    },
    offer: async (sessionId: SessionId) =>
      await commit(
        async (scope) =>
          await store.sessions.setOffer(scope, sessionId, {
            message: 'Login screen ready to merge',
            actions: [
              { label: 'Send back', prompt: 'Change:', input: true },
              { label: 'Merge', prompt: 'Merge it now' },
            ],
            createdAt: LONG_AGO,
          }),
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

describe('away mode', () => {
  it('watches while it is on, tells the overseer when the person is back, and ends', async () => {
    const f = await fixture()
    await f.session()
    await f.away(false)
    expect(await f.job()).toBeUndefined()

    await f.away(true)
    await f.look()
    const { overseer } = await f.known()
    expect(overseer).toMatchObject({ starts: 1 })
    expect(await f.store.issues.getIssue(overseer!.issueId)).toMatchObject({
      ownerUserId: f.me,
      stage: 'in_progress',
    })

    // The next look keeps the one overseer.
    await f.look()
    expect((await f.known()).overseer).toEqual(overseer)

    const running = await f.session()
    await f.knows({ overseer: { ...overseer!, sessionId: running }, reports: {} })
    await f.away(false)
    await f.look()
    expect(await f.job()).toBeUndefined()
    expect((await f.mail(running)).map((m) => m.body)).toEqual([RETURNED_BODY])
  })

  it('tells an overseer that is still starting nothing, and waits to say the person is back', async () => {
    const f = await fixture()
    await f.session('idle', true)
    await f.away(true)
    await f.look()
    const { overseer } = await f.known()
    const starting = {
      overseer: { ...overseer!, sessionId: asSessionId(randomUUID()) },
      reports: {},
    }
    await f.knows(starting)
    expect(await f.look()).toMatchObject({ outcome: 'done' })
    expect(await f.known()).toEqual(starting)

    await f.away(false)
    await f.look()
    expect(await f.known()).toEqual(starting)
    // A start that never came does not keep the watch for ever.
    await f.knows({ ...starting, overseer: { ...starting.overseer, startedAt: 0 } })
    await f.look()
    expect(await f.job()).toBeUndefined()
  })

  it('answers a prompt with its recommended option once, and not as the person', async () => {
    const f = await fixture()
    const sessionId = await f.session('needs_user')
    await f.ask(sessionId)
    await f.away(true)
    await f.look()
    await f.look()
    const answers = await f.answers(sessionId)
    expect(answers).toHaveLength(1)
    expect(answers[0]).toMatchObject({
      createdBy: f.me,
      actor: 'system:away-mode',
      input: {
        via: 'interaction',
        answer: { kind: 'question', selections: [{ optionIndices: [2] }] },
      },
    })
  })

  it('takes the recommended action of an offer once, in its own name', async () => {
    const f = await fixture()
    const sessionId = await f.session('idle')
    await f.offer(sessionId)
    await f.away(true)
    await f.look()
    await f.look()
    const sent = await f.mail(sessionId)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ fromKind: 'system' })
    expect(sent[0]!.body).toContain('Merge it now')
    expect(await f.store.sessions.offersOf([sessionId])).toEqual({})
  })

  it('leaves everything alone while the person is there', async () => {
    const f = await fixture()
    const sessionId = await f.session('needs_user')
    await f.ask(sessionId)
    await f.offer(sessionId)
    await f.look()
    expect(await f.answers(sessionId)).toEqual([])
    expect(await f.mail(sessionId)).toEqual([])
  })

  it('names an idle session with an unfinished task to the overseer', async () => {
    const f = await fixture()
    const sessionId = await f.session('idle', true)
    await f.away(true)
    await f.look()
    const { overseer, reports } = await f.known()
    expect(Object.keys(reports)).toEqual([sessionId])
    const launch = await f.store.effects.liveOnTargets([
      { kind: 'session', id: overseer!.sessionId },
    ])
    const [record] = await f.store.effects.getMany(launch.map((e) => e.id))
    expect((record!.input as { initialPrompt: string }).initialPrompt).toContain(sessionId)
  })
})

it('starts watching when the preference is saved', async () => {
  const f = await fixture()
  await f.save(true)
  const owed = await scheduledReactions(f.store)
  expect(owed.map((job) => [job.kind, job.key])).toEqual([['reaction.away.watch', f.me]])
  await expectReactionsSettle(f.store)
  expect(await f.job()).toBeDefined()
})

describe('what the overseer hears about', () => {
  const row = (agentState: AgentRuntimeState) =>
    ({ id: 's1', status: 'live' satisfies SessionMeta['status'], agentState }) as SessionRow
  const now = Date.parse(LONG_AGO) + IDLE_AFTER_MS

  it('is a stop that lasts, and never a plan that is used up', () => {
    expect(stoppedWithWorkLeft(row(state('idle')), now)).toMatchObject({ stop: LONG_AGO })
    expect(stoppedWithWorkLeft(row(state('idle')), now - 1)).toBeUndefined()
    expect(stoppedWithWorkLeft(row(state('working')), now)).toBeUndefined()
    expect(
      stoppedWithWorkLeft(
        row({ ...state('errored'), error: { class: 'usage_limit', retryable: false } }),
        now,
      ),
    ).toBeUndefined()
  })

  it('is told twice of one stop, and of a session that keeps stopping only now and then', () => {
    const at = (stop: string) => [{ row: row(state('idle')), stop, why: '' }]
    const running = new Set(['s1'])
    const first = dueReports(at('a'), {}, running, 0)
    expect(first.due).toHaveLength(1)
    // It stops again at once: a nudge that changed nothing must not loop.
    expect(dueReports(at('b'), first.reports, running, REPORT_GAP_MS - 1).due).toEqual([])
    expect(dueReports(at('b'), first.reports, running, REPORT_GAP_MS).due).toHaveLength(1)
    const again = dueReports(at('a'), first.reports, running, REPEAT_AFTER_MS)
    expect(again.due).toHaveLength(1)
    expect(dueReports(at('a'), again.reports, running, 9 * REPEAT_AFTER_MS).due).toEqual([])
    expect(dueReports([], again.reports, new Set(), 0).reports).toEqual({})
  })
})
