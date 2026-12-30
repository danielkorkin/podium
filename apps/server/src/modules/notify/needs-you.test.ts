import {
  type AgentState,
  asIssueId,
  asSessionId,
  asUserId,
  firstAdminMemberId,
} from '@podium/model'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ledgerFor } from '../../ledger-composition'
import type { IssueRow, SessionRow, SessionStore } from '../../store'
import type { JobRow } from '../../store/jobs'
import { seedAgentSessions } from '../../test-support/agent-session-rows'
import { saveAgentState } from '../../test-support/agent-state-body'
import { issueRowFixture } from '../../test-support/issue-row'
import { openTestStore } from '../../test-support/open-test-store'
import { scheduledReactions } from '../../test-support/reactions'
import { testRecordWritingStores } from '../../test-support/record-writing-stores'
import { seedSessionRow } from '../../test-support/session-row-seed'
import { createJobKinds, type JobKinds, jobKinds } from '../jobs/kinds'
import { JobRunner } from '../jobs/runner'
import { sessionNowOf } from '../live-readings/session-now'
import '../reactions/server-reactions'
import { newsPayload, SESSION_PHASE_KIND } from './agent-news'
import { ATTENTION_PUSH } from './attention-push'
import { defineAttentionPushJob } from './attention-push-job'
import { agentNeed, needOf, taskNeed } from './needs-you'
import { defineNeedsYouJob, NEEDS_YOU } from './needs-you-job'
import { showAlert } from './show-alert'
import { tellAgentState } from './tell-agent-state'

const OWNER = firstAdminMemberId()
const LEAD = asSessionId('lead')
const WORKER = asSessionId('worker')
const EPIC = asIssueId('iss_epic')
const TASK = asIssueId('iss_task')
const at = '2026-12-01T10:00:00.000Z'
const options = { now: Date.now, effectExecutors: { get: () => undefined } }
const ntfy = vi.fn(async (_topic: string, _notice: { title: string; body: string }) => {})

let store: SessionStore
let stores: ReturnType<typeof testRecordWritingStores>
let runner: JobRunner
let shown: string[]
let offAttention: (() => void) | undefined

const idle = (since = at): AgentState => ({ state: 'idle', since, outcome: 'done' })
const phase = (state: AgentState['state'], since = at): AgentState => ({ state, since })
/** It holds its turn at a question only a person can answer. */
const asks = (since = at): AgentState => ({ state: 'blocked', since, need: { kind: 'question' } })

async function write(run: (scope: ReturnType<typeof fixtureWriteScope>) => Promise<void>) {
  await ledgerFor(store, options)
    .writes.system('boot.reconcile')
    .commit({ write: async (scope) => await run(scope as never) })
}
async function session(id: typeof LEAD, over: Partial<SessionRow>) {
  const row = await store.sessions.getSession(id)
  if (!row) throw new Error(`no session ${id}`)
  await seedSessionRow(store, fixtureWriteScope(), { ...row, ...over })
}
/** A live report of the state: saved, told and recorded in one transaction, as the server does. */
async function report(id: typeof LEAD, next: AgentState) {
  const prev = (await sessionNowOf(store, id))?.state
  await session(id, { status: 'live' })
  await store.transact(async () => {
    await saveAgentState(store, id, next)
    const told = { sessionId: id, ownerUserId: OWNER, status: 'live' as const }
    const news = await tellAgentState(store, told, prev, next)
    if (news)
      await store.events.appendEvent({
        ts: next.since,
        kind: SESSION_PHASE_KIND,
        subject: id,
        payload: newsPayload(news),
      })
  })
}
async function issue(id: string, over: Partial<IssueRow> = {}) {
  const before = await store.issues.getIssueLive(id)
  const machineId = store.hostMachine?.id ?? null
  const repoId = await store.repos.resolveRepoIdForPath('/alerts', machineId as never)
  const row =
    before ??
    issueRowFixture({
      id,
      seq: id === EPIC ? 1 : 2,
      ownerUserId: OWNER,
      createdByActor: `user:${OWNER}`,
      createdByOnBehalfOf: OWNER,
      title: id === EPIC ? 'Epic' : 'Task',
      stage: 'in_progress',
      worktreePath: null,
      repoId,
      repoPath: '/alerts',
      machineId,
      parentId: null,
      needsHuman: false,
      humanQuestion: null,
      humanQuestionAskedBy: null,
      humanQuestionAskedAt: null,
      blockedBy: [],
      branch: null,
    })
  await write(async (scope) => {
    await store.issues.upsertIssue(scope, { ...row, ...over })
  })
}
const offer = async (id: typeof LEAD, message: string, createdAt = at) =>
  await write(async (scope) => {
    await store.sessions.setOffer(scope, id, { message, actions: [], createdAt })
  })
const snooze = async (until: string | null) =>
  await write(async (scope) => {
    await store.sessions.setSnooze(scope, OWNER, WORKER, until)
  })
const moved = async (to: string, by: { session?: string; user?: string }) =>
  await store.events.appendEvent({
    ts: at,
    kind: 'issue.stage_changed',
    subject: TASK,
    payload: {
      to,
      ...(by.session ? { causedBySessionId: by.session } : {}),
      ...(by.user ? { causedByUserId: by.user } : {}),
    },
  })

/** Run a saved job now, without waiting for its time. */
async function runDue(row: JobRow) {
  await store.database.jobs.schedule({
    workspace: store.workspaceId,
    kind: row.kind,
    key: row.key,
    lane: 'worker',
    dueAt: 0,
    payloadJson: row.payloadJson,
  })
  const result = await runner.runNow(row.kind, store.workspaceId, row.key)
  if (!result || 'error' in result) throw new Error(`${row.kind}: ${JSON.stringify(result)}`)
}

/** Run every alert job that is owed, the settling time aside, and list what went to ntfy. */
async function alerts(): Promise<string[]> {
  ntfy.mockClear()
  for (let round = 0; round < 6; round += 1) {
    const owed = [
      ...(await scheduledReactions(store)).filter((r) => r.kind.startsWith('reaction.notify.')),
      ...(await store.database.jobs.ofKind(store.workspaceId, ATTENTION_PUSH.kind)),
      ...(await store.database.jobs.ofKind(store.workspaceId, NEEDS_YOU.kind)),
    ].filter((row) => (row.dueAt ?? 0) < Date.now() + 60_000)
    if (owed.length === 0) break
    for (const row of owed) await runDue(row)
  }
  return ntfy.mock.calls.map(([, notice]) => notice.title)
}

beforeEach(async () => {
  store = await openTestStore(':memory:')
  stores = testRecordWritingStores(store.database, options)
  await seedAgentSessions(store, [LEAD, WORKER])
  store = await stores.store(store.workspaceId)
  const settings = await store.settings.getSettingsFor(OWNER)
  await write(async () => {
    await store.settings.setSettingsFor(
      OWNER,
      { ...settings, notifications: { ...settings.notifications, ntfyTopic: 'mine' } },
      at,
    )
  })
  await issue(EPIC)
  await issue(TASK, { parentId: EPIC })
  await session(LEAD, { status: 'live', issueId: EPIC })
  await saveAgentState(store, LEAD, phase('working'))
  await session(WORKER, { status: 'live', issueId: TASK })
  await saveAgentState(store, WORKER, phase('working'))
  const kinds: JobKinds = createJobKinds()
  for (const kind of jobKinds.all()) if (kind.kind.startsWith('reaction.')) kinds.define(kind)
  defineAttentionPushJob(kinds, { ntfy })
  defineNeedsYouJob(kinds, { ntfy })
  runner = new JobRunner({
    database: store.database,
    kinds,
    lane: 'worker',
    holder: 'alerts',
    workspaceStore: async () => ({ store, release: () => undefined }),
  })
  shown = []
  offAttention = store.database.wakeUps.subscribeAttention(store.workspaceId, (names) => {
    shown.push(...(names ?? []))
  })
  await alerts()
})
afterEach(async () => {
  offAttention?.()
  await runner.close(0)
  await stores.close()
  await store.close()
})

describe('an agent under a live coordinator', () => {
  beforeEach(async () => {
    await issue(EPIC, { coordinatorSessionId: LEAD })
    await alerts()
  })

  it('keeps its offer for the coordinator', async () => {
    await offer(WORKER, 'Ready')
    await report(WORKER, idle())
    expect(await alerts()).toEqual([])
    expect(await agentNeed(store, WORKER)).toBeUndefined()
  })

  it('still alerts on an error and on a prompt only a person can answer', async () => {
    await report(WORKER, phase('blocked'))
    expect(await alerts()).toEqual(['worker needs you'])
    await report(WORKER, phase('error', '2026-12-01T10:01:00.000Z'))
    expect(await alerts()).toEqual(['worker hit an error'])
  })

  it('lets the coordinator itself ask, on whichever task it sits', async () => {
    await offer(LEAD, 'Merge?')
    await report(LEAD, idle())
    expect(await alerts()).toEqual(['lead has an offer for you'])
    await session(LEAD, { issueId: TASK })
    expect(await agentNeed(store, LEAD)).toMatchObject({ kind: 'offer' })
  })

  it('sends a held offer once when the coordinator ends', async () => {
    await offer(WORKER, 'Ready')
    await report(WORKER, idle())
    expect(await alerts()).toEqual([])
    await session(LEAD, { status: 'exited' })
    expect(await alerts()).toEqual(['worker has an offer for you'])
    await session(LEAD, { archived: true })
    expect(await alerts()).toEqual([])
  })

  it('sends it when the coordinator steps down, and not when another takes over', async () => {
    await offer(WORKER, 'Ready')
    await report(WORKER, idle())
    await seedAgentSessions(store, ['second'])
    await session(asSessionId('second'), { status: 'live', issueId: EPIC })
    await issue(EPIC, { coordinatorSessionId: asSessionId('second') })
    expect(await alerts()).toEqual([])
    await issue(EPIC, { coordinatorSessionId: null })
    expect(await alerts()).toEqual(['worker has an offer for you'])
  })

  it('leaves the review of a task below to the coordinator', async () => {
    await report(WORKER, idle())
    await issue(TASK, { stage: 'review' })
    await moved('review', { session: WORKER })
    expect(await alerts()).toEqual([])
  })

  it('lets a request only a person can answer through', async () => {
    await report(WORKER, idle())
    await issue(TASK, {
      needsHuman: true,
      humanQuestion: 'Which name?',
      humanQuestionAskedBy: WORKER,
      humanQuestionAskedAt: at,
    })
    expect(await alerts()).toEqual(['Task needs a decision'])
  })
})

describe('offers', () => {
  it('alert once with their first line, in browsers too', async () => {
    await offer(WORKER, 'Login ready to merge\nMore text')
    await report(WORKER, idle())
    expect(await alerts()).toEqual(['worker has an offer for you'])
    expect(ntfy.mock.calls[0]?.[1].body).toBe('Login ready to merge')
    await vi.waitFor(() => expect(shown).toEqual([`${WORKER} offer:${at}`]))
    const notifyBrowsers = vi.fn(async () => {})
    await showAlert(store, { notifyBrowsers }, shown[0] ?? '')
    expect(notifyBrowsers).toHaveBeenCalledWith(
      OWNER,
      { sessionId: WORKER },
      expect.objectContaining({ body: 'Login ready to merge' }),
    )
    await report(WORKER, phase('working'))
    await report(WORKER, idle('2026-12-01T10:05:00.000Z'))
    expect(await alerts()).toEqual([])
    await offer(WORKER, 'A second one', '2026-12-01T10:06:00.000Z')
    expect(await alerts()).toEqual(['worker has an offer for you'])
  })

  it('and the end of the same turn are one alert', async () => {
    await offer(WORKER, 'Ready')
    await report(WORKER, idle())
    expect(await alerts()).toHaveLength(1)
    await offer(WORKER, 'Another', '2026-12-01T10:06:00.000Z')
    await report(WORKER, phase('working'))
    expect(await alerts()).toEqual(['worker has an offer for you'])
    await report(WORKER, idle('2026-12-01T10:07:00.000Z'))
    expect(await alerts()).toEqual([])
    // A prompt that stops the agent is a need of its own.
    await report(WORKER, asks('2026-12-01T10:08:00.000Z'))
    expect(await alerts()).toEqual(['worker needs you'])
  })
})

describe('snoozed agents', () => {
  it('stay quiet, and alert once when a timed snooze ends', async () => {
    const until = Date.now() + 3_600_000
    await snooze(new Date(until).toISOString())
    await report(WORKER, asks())
    expect(await alerts()).toEqual([])
    const [owed] = await store.database.jobs.ofKind(store.workspaceId, NEEDS_YOU.kind)
    expect(owed?.dueAt).toBe(until)
    vi.spyOn(Date, 'now').mockReturnValue(until + 1)
    try {
      if (owed) await runDue(owed)
    } finally {
      vi.restoreAllMocks()
    }
    expect(ntfy).toHaveBeenCalledTimes(1)
    expect(await store.database.jobs.ofKind(store.workspaceId, NEEDS_YOU.kind)).toEqual([])
  })

  it('say nothing after the snooze is lifted by hand', async () => {
    await snooze(new Date(Date.now() + 3_600_000).toISOString())
    await report(WORKER, asks())
    await alerts()
    await write(async (scope) => await store.sessions.clearSnooze(scope, OWNER, WORKER))
    expect(await alerts()).toEqual([])
    expect(await store.database.jobs.ofKind(store.workspaceId, NEEDS_YOU.kind)).toEqual([])
  })
})

describe('tasks no agent asks about', () => {
  beforeEach(async () => await report(WORKER, idle()))

  it('alert when an agent moved them to review, once per move', async () => {
    await moved('review', { session: WORKER, user: OWNER })
    await issue(TASK, { stage: 'review' })
    expect(await alerts()).toEqual(['Task is ready for review'])
    await issue(TASK, { title: 'Renamed' })
    await report(WORKER, idle('2026-12-01T10:09:00.000Z'))
    expect(await alerts()).toEqual([])
    await issue(TASK, { stage: 'in_progress' })
    await issue(TASK, { stage: 'review' })
    await moved('review', { session: WORKER })
    expect(await alerts()).toEqual(['Renamed is ready for review'])
  })

  it('stay quiet when the person moved them, while an agent works, and when an agent asks', async () => {
    await issue(TASK, { stage: 'review' })
    await moved('review', { user: OWNER })
    expect(await alerts()).toEqual([])
    await moved('review', { session: WORKER })
    await report(WORKER, phase('working'))
    expect(await taskNeed(store, TASK)).toBeUndefined()
    await offer(WORKER, 'Merge?')
    await report(WORKER, idle())
    expect(await alerts()).toEqual(['worker has an offer for you'])
  })

  it('wait for what blocks them', async () => {
    const choice = asIssueId('iss_choice')
    // The person's own decision task is no news to them; the one an agent filed is.
    await issue('iss_own', { seq: 3, type: 'decision' })
    await issue(choice, { seq: 4, type: 'decision', createdByActor: `session:${WORKER}` })
    await write(async () => await store.issues.addIssueDep(choice, EPIC))
    expect(await alerts()).toEqual([])
    await issue(EPIC, { stage: 'done', closedReason: 'done' })
    expect(await alerts()).toEqual(['Task needs a decision'])
  })

  it('and agents of a finished task ask nothing', async () => {
    await issue(TASK, { stage: 'done', closedReason: 'done' })
    await report(WORKER, asks())
    expect(await alerts()).toEqual([])
    expect(await needOf(store, `issue:${TASK}`)).toBeUndefined()
  })
})

it('an ownerless or unknown source needs nobody', async () => {
  expect(await agentNeed(store, asSessionId('gone'))).toBeUndefined()
  expect(asUserId(OWNER)).toBe(OWNER)
})

describe('a person who is away with an overseer at work', () => {
  const OVERSEER = asSessionId('overseer-session')
  const back = async () =>
    await write(async () => {
      await store.settings.userPreferences.set(OWNER, 'away.enabled', false, at)
    })
  beforeEach(async () => {
    await seedAgentSessions(store, [OVERSEER])
    await session(OVERSEER, {
      role: 'overseer',
      ownerUserId: OWNER,
      status: 'live',
    })
    await saveAgentState(store, OVERSEER, phase('working'))
    await write(async () => {
      await store.settings.userPreferences.set(OWNER, 'away.enabled', true, at)
      const run = await store.overseer.openOrGetRun(OWNER, at)
      await store.overseer.startSession(run.id, OVERSEER, at)
    })
    await alerts()
  })

  it('is pushed no offer and no review, and none of them later', async () => {
    await offer(WORKER, 'Ready to merge')
    expect(await alerts()).toEqual([])
    // Their open browsers are still told, as of any other turn.
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    await back()
    await report(WORKER, idle())
    expect(await alerts()).toEqual([])
    await offer(WORKER, 'Another one', '2026-12-01T10:05:00.000Z')
    expect(await alerts()).toEqual(['worker has an offer for you'])
  })

  it('is never told that the overseer itself waits', async () => {
    await saveAgentState(store, OVERSEER, asks())
    expect(await agentNeed(store, OVERSEER)).toBeUndefined()
  })
})
