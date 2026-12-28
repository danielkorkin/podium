/**
 * AUTO-FIX OF A PULL REQUEST, THE SERVER'S HALF: the switch, what the machine is told to watch,
 * and what its report does, through the production command, setting and report paths.
 */
import {
  asIssueId,
  asUserId,
  firstAdminMemberId,
  type IssueId,
  PULL_AUTO_FIX_TRIES,
  type PullAutoFix,
} from '@podium/model'
import type { PullOutcomeReport } from '@podium/protocol/daemon'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionRegistry } from '../../live/relay'
import { SELF_HOSTED_WORKSPACE_ID } from '../../self-hosted-workspace'
import { seedAgentSessions } from '../../test-support/agent-session-rows'
import { OPERATOR } from '../../test-support/capabilities'
import { attachHostDaemon } from '../../test-support/host-daemon'
import { reportToServer } from '../../test-support/machine-reports'
import { seedRows } from '../../test-support/seed-rows'
import { syncWatchedRefs } from './git-ref-watch'
import { afterOutcome } from './pull-auto-fix'

const URL = 'https://github.com/acme/widgets/pull/7'
const BRANCH = 'issue/1-search'

describe('what a report does to auto-fix', () => {
  const fix: PullAutoFix = { by: asUserId('u1'), since: 's', tries: 0 }
  const report = (over: Partial<PullOutcomeReport> = {}) => ({
    outcome: 'failing' as const,
    commit: 'c1',
    branch: BRANCH,
    fromFork: false,
    ...over,
  })

  it('sends each failed commit once, then stops when the tries are used up', () => {
    let held = fix
    for (let n = 1; n <= PULL_AUTO_FIX_TRIES; n++) {
      const next = afterOutcome(held, report({ commit: `c${n}` }), BRANCH)
      expect(next).toEqual({ fix: { ...fix, tries: n, sentCommit: `c${n}` }, send: true })
      held = next.fix as PullAutoFix
      expect(afterOutcome(held, report({ commit: `c${n}` }), BRANCH)).toEqual({
        fix: held,
        send: false,
      })
    }
    expect(afterOutcome(held, report({ commit: 'last' }), BRANCH)).toEqual({
      fix: { ...held, stopped: 'tries' },
      send: false,
    })
    // Passing in between starts the count again.
    const passed = afterOutcome(held, report({ outcome: 'passing' }), BRANCH).fix as PullAutoFix
    expect(passed.tries).toBe(0)
    expect(afterOutcome(passed, report({ commit: 'last' }), BRANCH).send).toBe(true)
  })

  it('stops for a pull request the agent’s branch cannot reach, and ends with it', () => {
    for (const over of [{ fromFork: true }, { branch: 'other' }])
      expect(afterOutcome(fix, report(over), BRANCH)).toEqual({
        fix: { ...fix, stopped: 'branch' },
        send: false,
      })
    expect(afterOutcome(fix, report({ outcome: 'ended' }), BRANCH)).toEqual({
      fix: null,
      send: false,
    })
  })
})

const open: SessionRegistry[] = []
afterEach(async () => {
  for (const registry of open.splice(0)) await registry.dispose()
})

async function world() {
  const registry = await SessionRegistry.create(undefined, undefined, { instanceId: 'default' })
  open.push(registry)
  await attachHostDaemon(registry, () => {}, { repos: ['/r'] })
  const store = registry.sessionStore
  const machineId = store.hostMachine!.id
  const created = await registry.issues.crud.create(registry.issues.reports.store.serverWriter, {
    repoPath: '/r',
    title: 'Search',
    startNow: false,
  })
  const id = created.id as IssueId
  const plant = async (over: Record<string, unknown> = {}) =>
    await seedRows(store, async () => {
      const row = await store.issues.getIssue(id)
      await store.issues.upsertIssue(fixtureWriteScope(), {
        ...row!,
        machineId,
        branch: BRANCH,
        worktreePath: '/r/.worktrees/issue-1',
        prUrl: URL,
        ...over,
      })
    })
  await plant()
  const flip = async (on: boolean, capability: unknown = OPERATOR) =>
    await registry.issueCommands.dispatch({ capability } as never, 'issues', 'setPullAutoFix', {
      id,
      on,
    })
  const fix = async () => (await store.issues.getIssue(id))?.prAutoFix ?? null
  const watched = async () =>
    (await store.transact(async () => await syncWatchedRefs(store, machineId)))?.value.pulls ?? []
  const report = async (over: Partial<PullOutcomeReport> = {}) =>
    await reportToServer(registry, machineId, 'pullOutcome', {
      issueId: id,
      url: URL,
      since: (await fix())?.since ?? 'none',
      outcome: 'failing',
      commit: 'c1',
      branch: BRANCH,
      fromFork: false,
      checks: [{ name: 'unit tests', url: null, log: 'Error: expected 1' }],
      ...over,
    })
  const mail = async () => await store.messages.listMessagesFor({ kind: 'issue', id })
  return { registry, store, id, machineId, plant, flip, fix, watched, report, mail }
}

describe('the switch', () => {
  it('is off until a person turns it on; then the task’s machine watches the pull request', async () => {
    const w = await world()
    expect(await w.fix()).toBeNull()
    expect(await w.watched()).toEqual([])
    await w.flip(true)
    const on = await w.fix()
    expect(on).toMatchObject({ by: await firstAdminMemberId(w.store), tries: 0 })
    expect(await w.watched()).toEqual([
      { issueId: w.id, repoPath: '/r', url: URL, since: on!.since },
    ])
    await w.flip(false)
    expect(await w.fix()).toBeNull()
    expect(await w.watched()).toEqual([])
  })

  it('refuses an agent, and a task with nothing to fix or nowhere to fix it', async () => {
    const w = await world()
    await seedAgentSessions(w.store, ['agent'])
    const agent = {
      workspaceId: SELF_HOSTED_WORKSPACE_ID,
      role: 'worker',
      scope: { kind: 'subtree', rootId: w.id },
      actorSessionId: 'agent',
      onBehalfOf: await firstAdminMemberId(w.store),
    }
    await expect(w.flip(true, agent)).rejects.toThrow()
    await w.plant({ prUrl: 'https://git.example.test/a/b/pulls/7' })
    await expect(w.flip(true)).rejects.toThrow('no pull request on GitHub')
    await w.plant({ worktreePath: null })
    await expect(w.flip(true)).rejects.toThrow('its own branch')
    expect(await w.fix()).toBeNull()
  })
})

describe('a report', () => {
  it('sends one message per failed commit, for the member who turned it on', async () => {
    const w = await world()
    await w.flip(true)
    expect(await w.report()).toBeUndefined()
    await w.report()
    const sent = await w.mail()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ lifecycle: 'wake', urgency: 'next-turn' })
    expect(sent[0]?.body).toContain('> Failed: unit tests\n>\n> Error: expected 1')
    expect(await w.fix()).toMatchObject({ tries: 1, sentCommit: 'c1' })
    await w.report({ commit: 'c2' })
    expect(await w.mail()).toHaveLength(2)
  })

  it('does nothing for an old switch-on, another pull request or a closed task', async () => {
    const w = await world()
    await w.flip(true)
    await w.report({ since: 'earlier' })
    await w.report({ url: `${URL}1` })
    await w.report({ issueId: asIssueId('iss_none') })
    await w.plant({ stage: 'done', closedReason: 'completed' })
    await w.report()
    expect(await w.mail()).toEqual([])
  })

  it('turns it off when the pull request ended, and changes nothing else', async () => {
    const w = await world()
    await w.flip(true)
    const before = await w.store.issues.getIssue(w.id)
    await w.report({ outcome: 'ended', checks: [] })
    const after = await w.store.issues.getIssue(w.id)
    expect(after?.prAutoFix ?? null).toBeNull()
    expect([after?.stage, after?.closedReason, after?.prUrl]).toEqual([
      before?.stage,
      before?.closedReason,
      URL,
    ])
    expect(await w.mail()).toEqual([])
  })
})
