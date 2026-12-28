/**
 * WHAT A TASK SAYS OF ITS TESTS (POD-13): a run asked for as a machine command, its result kept on
 * the task, and the git state probe's word on whether the code is still the code that was tested.
 * Over a real registry; the machine is played by the test.
 */
import {
  asMutationId,
  asSessionId,
  firstAdminMemberId,
  type IssueId,
  type IssueTestRun,
  mintDeviceId,
  type RepoId,
} from '@podium/model'
import type { TestsRunCommandBody } from '@podium/protocol/daemon'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { type CommandPrincipal, userCommandPrincipal } from '../../command-principal'
import { SessionRegistry } from '../../live/relay'
import { SELF_HOSTED_WORKSPACE_ID } from '../../self-hosted-workspace'
import { endCommandAsMachine } from '../../test-support/machine-command-end'
import { openTestStore } from '../../test-support/open-test-store'
import { seedRows } from '../../test-support/seed-rows'
import { commandRecordInput } from '../effects/published-input'
import { saveReportedTests, testsToAsk } from './test-state'
import { worktreePartition } from './worktree-partition'
import { cancelWorktreeRuns } from './worktree-setup-command'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const reg of registries.splice(0)) await reg.dispose()
})

const PATH = '/r/.worktrees/issue-1'
const HASH = 'a'.repeat(64)
const REVIEW = {
  hash: HASH,
  commands: {
    copy: [],
    test: { posix: ['bun test'], windows: ['bun test'], results: ['junit.xml'] },
    setupTimeoutSeconds: 600,
    teardownTimeoutSeconds: 120,
  },
  scripts: [],
}
const RUN: IssueTestRun = {
  id: 'run-1',
  outcome: 'failed',
  counts: { passed: 3, failed: 1, skipped: 0 },
  failures: [{ name: 'adds' }],
  results: ['junit.xml'],
  commit: 'c'.repeat(40),
  tree: 'd'.repeat(40),
  endedAt: '2026-12-28T10:00:00.000Z',
}

async function setUp(worktreePath: string | null = PATH) {
  const store = await openTestStore(':memory:')
  const owner = await firstAdminMemberId(store)
  const machineId = store.hostMachine!.id
  await store.machines.upsertMachine({
    id: machineId,
    name: 'test-host',
    hostname: 'test-host',
    tokenHash: 'test',
    ownerUserId: owner,
    assignment: { server: true, agentExecution: true },
  })
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  await store.repos.addRepo('/r', machineId, 'git@github.com:example/r.git')
  const created = await reg.services.issues.crud.create(
    reg.services.issues.reports.store.serverWriter,
    { repoPath: '/r', title: 'Sums', startNow: false, stage: 'proposed', machineId },
  )
  const id = created.id as IssueId
  const row = (await store.issues.getIssue(id))!
  await seedRows(store, () =>
    store.issues.upsertIssue(fixtureWriteScope(), { ...row, machineId, worktreePath }),
  )
  const person = userCommandPrincipal(SELF_HOSTED_WORKSPACE_ID, owner, 'admin')
  const ask = async (input: Record<string, unknown> = {}, principal: CommandPrincipal = person) =>
    await reg.services.syncWrite.submit(
      {
        mutationId: asMutationId(mintDeviceId('mut_')),
        command: 'effects.create',
        version: 1,
        input: {
          id: mintDeviceId('eff_'),
          kind: 'tests.run',
          target: { kind: 'issue', id },
          input,
        },
      },
      principal,
      'trpc',
    )
  const open = async () =>
    await store.machineCommands.openOfKindInPartition(worktreePartition(PATH), 'tests.run')
  const end = async (
    state: 'succeeded' | 'failed',
    result: unknown,
    reason?: string,
  ): Promise<void> =>
    await endCommandAsMachine(store, (await open())!.id, {
      state,
      result,
      ...(reason ? { reason } : {}),
    })
  const state = async () => await store.issues.tests.get(id)
  const probed = async (
    reported: { declared: boolean; stale?: boolean },
    asked?: Awaited<ReturnType<typeof testsToAsk>>,
  ) =>
    await saveReportedTests(
      store,
      (write) =>
        seedRows(store, async () => await write(fixtureWriteScope())) as ReturnType<typeof write>,
      (await store.issues.getIssue(id))!,
      asked,
      reported,
      '2026-12-28T11:00:00.000Z',
    )
  return { store, owner, person, id, repoId: row.repoId as RepoId, ask, open, end, state, probed }
}

describe('a run of the tests', () => {
  it('is one command in the worktree’s partition, with the person’s approvals', async () => {
    const t = await setUp()
    await t.store.projectCommands.approve(t.owner, t.repoId, HASH, new Date().toISOString())
    expect(await t.ask()).toMatchObject({ outcome: 'applied' })
    expect(JSON.parse((await t.open())!.bodyJson!) as TestsRunCommandBody).toEqual({
      issueId: t.id,
      repoPath: '/r',
      worktreePath: PATH,
      grant: { approved: [HASH] },
    })
    expect(await t.ask()).toMatchObject({
      outcome: 'rejected',
      refusal: { message: expect.stringContaining('already running') },
    })
  })

  it('keeps what the machine saw on the task', async () => {
    const t = await setUp()
    await t.ask()
    await t.end('succeeded', { run: RUN })
    expect(await t.state()).toMatchObject({ id: t.id, run: RUN })
    expect((await t.state())?.stale).toBeUndefined()
  })

  it('is stale at once when files changed while it ran', async () => {
    const t = await setUp()
    await t.ask()
    await t.end('succeeded', { run: { ...RUN, changed: ['src/a.ts'] } })
    expect(await t.state()).toMatchObject({ stale: true })
  })

  it('that never ran leaves the last result, and a result nobody can read is none', async () => {
    const t = await setUp()
    await t.ask()
    await t.end('failed', { review: REVIEW }, 'needs-approval')
    expect(await t.state()).toBeUndefined()
    await t.ask()
    await t.end('succeeded', { run: { ...RUN, outcome: 'great' } })
    expect(await t.state()).toBeUndefined()
    await t.ask()
    await t.end('succeeded', { run: RUN })
    await t.ask()
    await t.end('failed', {}, 'no-tests')
    expect((await t.state())?.run?.id).toBe('run-1')
  })

  it('is refused without a worktree', async () => {
    const t = await setUp(null)
    expect(await t.ask()).toMatchObject({
      outcome: 'rejected',
      refusal: { message: expect.stringContaining('no worktree') },
    })
  })

  it('stops when the worktree is about to be removed', async () => {
    const t = await setUp()
    await t.ask()
    await t.store.transact(async () => await cancelWorktreeRuns(t.store, PATH))
    expect(await t.open()).toBeUndefined()
  })
})

describe('who asks for a run', () => {
  const agentOf = (person: CommandPrincipal) =>
    ({
      ...person,
      capability: {
        ...(person as { capability: object }).capability,
        actorSessionId: asSessionId('s1'),
      },
    }) as CommandPrincipal

  it('an agent runs with its person’s approvals, and the result says an agent asked', async () => {
    const t = await setUp()
    await t.store.projectCommands.approve(t.owner, t.repoId, HASH, new Date().toISOString())
    expect(await t.ask({}, agentOf(t.person))).toMatchObject({ outcome: 'applied' })
    expect(JSON.parse((await t.open())!.bodyJson!)).toMatchObject({
      grant: { approved: [HASH] },
      byAgent: true,
    })
    const [record] = await t.store.effects.listCommandRecords(
      { target: { kind: 'issue', id: t.id } },
      5,
    )
    expect(commandRecordInput('tests.run', record?.input)).toEqual({ issueId: t.id, byAgent: true })
    await t.end('succeeded', { run: RUN })
    expect((await t.state())?.run?.byAgent).toBe(true)
    await t.ask()
    // Only the server says who asked.
    await t.end('succeeded', { run: { ...RUN, byAgent: true } })
    expect((await t.state())?.run?.byAgent).toBeUndefined()
  })

  it('can hand in no result', async () => {
    const t = await setUp()
    for (const principal of [t.person, agentOf(t.person)])
      expect(await t.ask({ run: { ...RUN, outcome: 'passed' } }, principal)).toMatchObject({
        outcome: 'rejected',
      })
    expect(await t.open()).toBeUndefined()
    expect(await t.state()).toBeUndefined()
  })

  it('the next run is told what the last one wrote', async () => {
    const t = await setUp()
    await t.ask()
    await t.end('succeeded', { run: { ...RUN, wrote: ['test.log'] } })
    await t.ask()
    expect(JSON.parse((await t.open())!.bodyJson!)).toMatchObject({ wrote: ['test.log'] })
  })
})

describe('the approval given with a run', () => {
  const waiting = async () => {
    const t = await setUp()
    await t.ask()
    await t.end('failed', { review: REVIEW }, 'needs-approval')
    return t
  }

  it('is stored for the person who was shown the commands, and the run gets it', async () => {
    const t = await waiting()
    expect(await t.ask({ approve: HASH })).toMatchObject({ outcome: 'applied' })
    expect((JSON.parse((await t.open())!.bodyJson!) as TestsRunCommandBody).grant.approved).toEqual(
      [HASH],
    )
  })

  it('is refused for commands no machine showed', async () => {
    const t = await waiting()
    expect(await t.ask({ approve: 'b'.repeat(64) })).toMatchObject({ outcome: 'rejected' })
    expect(await t.open()).toBeUndefined()
  })

  it('is refused from an agent, which may still ask for a run', async () => {
    const t = await waiting()
    const agent = {
      ...t.person,
      capability: {
        ...(t.person as { capability: object }).capability,
        actorSessionId: asSessionId('s1'),
      },
    } as CommandPrincipal
    expect(await t.ask({ approve: HASH }, agent)).toMatchObject({ outcome: 'rejected' })
    expect((await t.store.projectCommands.grant(t.owner, t.repoId)).approved).toEqual([])
  })
})

describe('what the git state probe says of the tests', () => {
  it('says "not run" for a project that declares tests, until it no longer does', async () => {
    const t = await setUp()
    await t.probed({ declared: false })
    expect(await t.state()).toBeUndefined()
    await t.probed({ declared: true })
    expect(await t.state()).toEqual({ id: t.id, updatedAt: '2026-12-28T11:00:00.000Z' })
    await t.probed({ declared: false })
    expect(await t.state()).toBeUndefined()
  })

  it('marks a result stale, and fresh again when the tested code is back', async () => {
    const t = await setUp()
    await t.ask()
    await t.end('succeeded', { run: RUN })
    const asked = await testsToAsk(t.store, t.id)
    expect(asked).toEqual({ runId: 'run-1', request: { tree: RUN.tree, without: ['junit.xml'] } })
    await t.probed({ declared: true, stale: true }, asked)
    expect(await t.state()).toMatchObject({ run: RUN, stale: true })
    await t.probed({ declared: true, stale: false }, asked)
    expect((await t.state())?.stale).toBeUndefined()
    // When it was compared, so that nobody reads it as true of an edit made since.
    expect((await t.state())?.updatedAt).toBe('2026-12-28T11:00:00.000Z')
    // The result outlives the project's declaration.
    await t.probed({ declared: false })
    expect((await t.state())?.run?.id).toBe('run-1')
  })

  it('drops an answer about an earlier run', async () => {
    const t = await setUp()
    await t.ask()
    await t.end('succeeded', { run: RUN })
    const asked = await testsToAsk(t.store, t.id)
    await t.ask()
    await t.end('succeeded', { run: { ...RUN, id: 'run-2' } })
    await t.probed({ declared: true, stale: true }, asked)
    expect(await t.state()).toMatchObject({ run: { id: 'run-2' } })
    expect((await t.state())?.stale).toBeUndefined()
  })
})
