/**
 * A NEW WORKTREE'S SETUP ON THE SERVER (POD-18): when it is asked for, in what order, on whose
 * approval, and who may approve. Over a real registry; the machine is played by the test.
 */
import {
  asMutationId,
  asSessionId,
  asUserId,
  BUILTIN_HARNESS_KINDS,
  firstAdminMemberId,
  type IssueId,
  mintDeviceId,
  type RepoId,
} from '@podium/model'
import type { WorktreeFreeCommandBody, WorktreeSetupCommandBody } from '@podium/protocol/daemon'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { type CommandPrincipal, userCommandPrincipal } from '../../command-principal'
import { SessionRegistry } from '../../live/relay'
import { SELF_HOSTED_WORKSPACE_ID } from '../../self-hosted-workspace'
import { reportInventoryToServer } from '../../test-support/daemon-inventory'
import { settledEffects } from '../../test-support/effects'
import { endCommandAsMachine, startCommandAsMachine } from '../../test-support/machine-command-end'
import { openTestStore } from '../../test-support/open-test-store'
import { seedRows } from '../../test-support/seed-rows'
import { firstStartRunId } from '../../test-support/session-run'
import {
  cancelMachineCommand,
  commandIdOfEffect,
  createMachineCommand,
  getMachineCommand,
  MachineCommandRefusedError,
} from '../machine-commands'
import { freeWorktreeIfUnused } from './worktree-free-command'
import { worktreePartition } from './worktree-partition'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const reg of registries.splice(0)) await reg.dispose()
})

const PATH = '/r/.worktrees/issue-1-planned'
const BRANCH = 'issue/1-planned'
const HASH = 'a'.repeat(64)
const REVIEW = {
  hash: HASH,
  commands: {
    copy: [],
    setup: { posix: ['bun install'], windows: ['bun install'] },
    setupTimeoutSeconds: 600,
    teardownTimeoutSeconds: 120,
  },
  scripts: [{ path: 'setup.sh', sha256: 'c'.repeat(64) }],
}

async function setUp() {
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
  await reportInventoryToServer(reg, machineId, {
    os: 'linux',
    arch: 'x64',
    agents: BUILTIN_HARNESS_KINDS.map((kind) => ({
      kind,
      installed: true,
      login: { state: 'in' as const },
    })),
    tools: [],
    runtimeDrivers: [{ harness: 'claude-code', id: 'claude-pty', family: 'terminal' }],
  })
  const { id } = await reg.services.issues.crud.create(
    reg.services.issues.reports.store.serverWriter,
    { repoPath: '/r', title: 'Planned', startNow: false, stage: 'proposed', machineId },
  )
  const repoId = (await store.issues.getIssue(id))!.repoId as RepoId
  return { reg, store, owner, machineId, id, repoId }
}
type T = Awaited<ReturnType<typeof setUp>>

async function start(t: T): Promise<string> {
  const started = await t.reg.services.issues.gitWorkflow.start(t.id)
  await settledEffects(t.store, t.reg.live.effects?.runner)
  return firstStartRunId(asSessionId(String((started as { agentId?: string }).agentId)))
}
const openSetup = async (t: T) =>
  await t.store.machineCommands.openOfKindInPartition(worktreePartition(PATH), 'worktree.setup')
const bodyOf = (row: { bodyJson: string | null } | undefined) =>
  JSON.parse(row?.bodyJson ?? 'null') as WorktreeSetupCommandBody
const endRun = async (t: T, runId: string, folder: { created: boolean; projectFile?: true }) =>
  await endCommandAsMachine(t.store, runId, {
    state: 'succeeded',
    result: { workFolder: { path: PATH, branch: BRANCH, ...folder }, cwd: PATH },
  })
/** Started, the worktree made, its setup ended waiting for approval. */
async function waitingForApproval(): Promise<T> {
  const t = await setUp()
  await endRun(t, await start(t), { created: true, projectFile: true })
  await endCommandAsMachine(t.store, (await openSetup(t))!.id, {
    state: 'failed',
    reason: 'needs-approval',
    result: { review: REVIEW },
  })
  return t
}
const ask = async (
  t: T,
  input: Record<string, unknown>,
  principal: CommandPrincipal = userCommandPrincipal(SELF_HOSTED_WORKSPACE_ID, t.owner, 'admin'),
) =>
  await t.reg.services.syncWrite.submit(
    {
      mutationId: asMutationId(mintDeviceId('mut_')),
      command: 'effects.create',
      version: 1,
      input: {
        id: mintDeviceId('eff_'),
        kind: 'worktree.setup',
        target: { kind: 'issue', id: t.id as IssueId },
        input,
      },
    },
    principal,
    'trpc',
  )

describe('when a setup is asked for', () => {
  it('before the first run, for a person who approved this project before; once', async () => {
    const t = await setUp()
    await t.store.projectCommands.approve(t.owner, t.repoId, HASH, new Date().toISOString())
    const runId = await start(t)
    const setup = await openSetup(t)
    const run = await t.store.machineCommands.get(runId)
    expect(setup!.seq).toBeLessThan(run!.seq)
    expect(bodyOf(setup)).toMatchObject({
      issueId: t.id,
      worktreePath: PATH,
      plan: { path: PATH, branch: BRANCH },
      grant: { approved: [HASH] },
    })
    await endCommandAsMachine(t.store, setup!.id, {
      state: 'succeeded',
      result: { outcome: 'done' },
    })
    await endRun(t, runId, { created: false })
    expect(await openSetup(t)).toBeUndefined()
  })

  it('not before the run with nothing approved; after it, when the run made the worktree', async () => {
    const t = await setUp()
    const runId = await start(t)
    expect(await openSetup(t)).toBeUndefined()
    await endRun(t, runId, { created: true, projectFile: true })
    const body = bodyOf(await openSetup(t))
    expect(body.grant).toEqual({ approved: [] })
    expect(body.plan).toBeUndefined()
  })

  it.each([
    { name: 'an adopted worktree', folder: { created: false } },
    { name: 'a project with no command file', folder: { created: true } },
  ])('never for $name', async ({ folder }) => {
    const t = await setUp()
    await endRun(t, await start(t), folder)
    expect(await openSetup(t)).toBeUndefined()
  })
})

describe('a setup planned before the first run', () => {
  const approved = async () => {
    const t = await setUp()
    await t.store.projectCommands.approve(t.owner, t.repoId, HASH, new Date().toISOString())
    const runId = await start(t)
    return { t, runId, setup: (await openSetup(t))!.id }
  }
  const made = async (t: T, runId: string) =>
    await getMachineCommand(t.store, commandIdOfEffect(`eff_worktree-setup_${runId}_made`))

  it('stays cancelled when a person cancels it before it began', async () => {
    const { t, runId, setup } = await approved()
    expect((await cancelMachineCommand(t.store, setup))?.state).toBe('cancelled')
    await endRun(t, runId, { created: true, projectFile: true })
    expect(await openSetup(t)).toBeUndefined()
    // The issue has its worktree, so the task's Retry asks for it again.
    expect(await ask(t, {})).toMatchObject({ outcome: 'applied' })
    expect(bodyOf(await openSetup(t)).grant.approved).toEqual([HASH])
  })

  it('stays cancelled when it is cancelled on the machine while the run waits', async () => {
    const { t, runId, setup } = await approved()
    await endCommandAsMachine(t.store, setup, { state: 'cancelled' })
    await endRun(t, runId, { created: true, projectFile: true })
    expect(await openSetup(t)).toBeUndefined()
  })

  it('is not asked for twice when the run’s end arrives before the cancel’s', async () => {
    const { t, runId, setup } = await approved()
    await startCommandAsMachine(t.store, setup)
    await cancelMachineCommand(t.store, setup)
    await endRun(t, runId, { created: true, projectFile: true })
    expect(await made(t, runId)).toBeUndefined()
  })

  it('may take its whole hour: nothing on the server ends the start that waits', async () => {
    const { t, runId, setup } = await approved()
    await startCommandAsMachine(t.store, setup)
    await startCommandAsMachine(t.store, runId)
    const { sessionId } = (await getMachineCommand(t.store, runId))!.body as { sessionId: string }
    const later = Date.now() + 2 * 60 * 60_000
    expect(await t.store.machineCommands.expireDue(later, 100)).toEqual([])
    await seedRows(t.store, async () =>
      expect(await t.store.effects.expireDue(fixtureWriteScope(), later, 100)).toEqual([]),
    )
    expect((await getMachineCommand(t.store, runId))?.state).toBe('running')
    expect(await t.store.sessions.getSession(asSessionId(sessionId))).toMatchObject({
      status: 'starting',
    })
  })

  it('gets another when the machine could not make the worktree for it', async () => {
    const { t, runId, setup } = await approved()
    await endCommandAsMachine(t.store, setup, { state: 'failed', reason: 'no-worktree' })
    await endRun(t, runId, { created: true, projectFile: true })
    expect((await openSetup(t))?.id).toBe((await made(t, runId))?.id)
    expect(await openSetup(t)).toBeDefined()
  })

  it('gets one after the run when it was refused at its creation', async () => {
    const t = await setUp()
    await t.store.projectCommands.approve(t.owner, t.repoId, HASH, new Date().toISOString())
    const partition = worktreePartition(PATH)
    const fillers: string[] = []
    for (let n = 0; ; n += 1) {
      try {
        const { command } = await createMachineCommand(t.store, {
          effectId: `eff_filler-${n}`,
          machineId: t.machineId,
          kind: 'worktree.setup',
          partition,
          body: {
            issueId: t.id,
            repoPath: '/r',
            worktreePath: PATH,
            grant: { approved: [] },
          } satisfies WorktreeSetupCommandBody,
        })
        fillers.push(command.id)
      } catch (error) {
        expect(error).toBeInstanceOf(MachineCommandRefusedError)
        break
      }
    }
    const runId = await start(t)
    expect(
      await getMachineCommand(t.store, commandIdOfEffect(`eff_worktree-setup_${runId}`)),
    ).toBeUndefined()
    for (const id of fillers) await cancelMachineCommand(t.store, id)
    await endRun(t, runId, { created: true, projectFile: true })
    expect((await made(t, runId))?.state).toBe('waiting')
  })

  it('stops when the start is cancelled before it has the worktree', async () => {
    const { t, runId, setup } = await approved()
    await cancelMachineCommand(t.store, runId)
    expect((await t.store.issues.getIssue(t.id))?.worktreePath ?? null).toBeNull()
    expect((await getMachineCommand(t.store, setup))?.state).toBe('cancelled')
  })

  it('finishes the worktree at the next start when it had begun and was stopped', async () => {
    const { t, runId, setup } = await approved()
    expect(bodyOf(await openSetup(t)).unfinished).toBeUndefined()
    await startCommandAsMachine(t.store, setup)
    await endCommandAsMachine(t.store, runId, { state: 'cancelled' })
    expect((await getMachineCommand(t.store, setup))?.cancelRequested).toBe(true)
    await endCommandAsMachine(t.store, setup, { state: 'cancelled' })
    await start(t)
    expect(bodyOf(await openSetup(t))).toMatchObject({ plan: { path: PATH }, unfinished: true })
  })
})

describe('approving and retrying', () => {
  it('a person approves what they were shown, and the setup is asked for with it', async () => {
    const t = await waitingForApproval()
    const reply = await ask(t, { approve: HASH })
    expect(reply).toMatchObject({ outcome: 'applied' })
    expect(bodyOf(await openSetup(t)).grant.approved).toEqual([HASH])
    // The scripts it covered are kept, so a machine can say later which one changed.
    expect(await t.store.projectCommands.grant(t.owner, t.repoId)).toEqual({
      approved: [HASH],
      scripts: [{ definition: expect.stringMatching(/^[0-9a-f]{64}$/), scripts: REVIEW.scripts }],
    })
  })

  it('refuses a hash no setup of the task reported', async () => {
    const t = await waitingForApproval()
    expect(await ask(t, { approve: 'b'.repeat(64) })).toMatchObject({ outcome: 'rejected' })
    expect((await t.store.projectCommands.grant(t.owner, t.repoId)).approved).toEqual([])
  })

  it('refuses an approval that comes through an agent’s session, and lets it retry', async () => {
    const t = await waitingForApproval()
    const person = userCommandPrincipal(SELF_HOSTED_WORKSPACE_ID, t.owner, 'admin')
    if (person.kind !== 'user') throw new Error('not a person')
    const inSession: CommandPrincipal = {
      ...person,
      capability: { ...person.capability, actorSessionId: asSessionId('sess_agent') },
    }
    const agent: CommandPrincipal = {
      kind: 'agent',
      workspaceId: person.workspaceId,
      agentSessionId: asSessionId('sess_agent'),
      parentBindingId: asSessionId('sess_agent'),
      onBehalfOf: t.owner,
      chain: [],
      capability: { ...person.capability, actorSessionId: asSessionId('sess_agent') },
    } as unknown as CommandPrincipal
    for (const principal of [inSession, agent]) {
      expect(await ask(t, { approve: HASH }, principal)).toMatchObject({ outcome: 'rejected' })
      expect((await t.store.projectCommands.grant(t.owner, t.repoId)).approved).toEqual([])
    }
    expect(await ask(t, {}, agent)).toMatchObject({ outcome: 'applied' })
    expect(bodyOf(await openSetup(t)).grant.approved).toEqual([])
  })

  it('keeps one person’s approval from another', async () => {
    const t = await waitingForApproval()
    await ask(t, { approve: HASH })
    expect(await t.store.projectCommands.grant(asUserId('someone-else'), t.repoId)).toEqual({
      approved: [],
    })
  })
})

describe('a removal', () => {
  it('cancels an open setup and carries what its person approved', async () => {
    const t = await setUp()
    await endRun(t, await start(t), { created: true, projectFile: true })
    await t.store.projectCommands.approve(t.owner, t.repoId, HASH, new Date().toISOString())
    const setup = (await openSetup(t))!
    for (const session of await t.store.sessions.findSessionsByIssueIds([t.id])) {
      await seedRows(
        t.store,
        async () =>
          await t.store.sessions.updateColumns(
            fixtureWriteScope(),
            session.id,
            { status: 'exited' },
            {},
          ),
      )
    }
    expect(await freeWorktreeIfUnused(t.store, t.id, { onBehalfOf: t.owner })).toBe('stored')
    expect((await getMachineCommand(t.store, setup.id))?.state).toBe('cancelled')
    const free = await t.store.machineCommands.openOfKindInPartition(
      worktreePartition(PATH),
      'worktree.free',
    )
    const body = JSON.parse(free!.bodyJson ?? 'null') as WorktreeFreeCommandBody
    expect(body.projectCommands).toEqual({ approved: [HASH] })
  })
})

describe('overrides', () => {
  it('are stored per person, and an empty value removes them', async () => {
    const t = await setUp()
    const now = new Date().toISOString()
    await t.store.projectCommands.setOverrides(t.owner, t.repoId, { setup: 'echo mine' }, now)
    expect(await t.store.projectCommands.overrides(t.owner, t.repoId)).toEqual({
      setup: 'echo mine',
    })
    await t.store.projectCommands.setOverrides(t.owner, t.repoId, {}, now)
    expect(await t.store.projectCommands.overrides(t.owner, t.repoId)).toBeUndefined()
  })
})
