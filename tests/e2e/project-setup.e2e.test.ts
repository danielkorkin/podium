/**
 * A PROJECT'S SETUP ACROSS A REAL SERVER AND A REAL DAEMON PROCESS (POD-18): a task's worktree
 * waits for its person, is set up after they approve what the machine read, and is torn down when
 * the task closes; the next started task's worktree is set up before its agent is launched.
 *
 * Its tests run the same way (POD-13), and the task keeps what the machine saw.
 *
 * The daemon has no terminal host, so no agent ever binds: how a start ends, and the setup a run
 * that made a worktree asks for, are tested on the server (`worktree-setup-command.test.ts`).
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asIssueId, type IssueId, type MachineId, mintDeviceId } from '@podium/model'
import { submitNow, wireSchemaDigest } from '@podium/protocol'
import type { TestsRunCommandResult, WorktreeSetupCommandResult } from '@podium/protocol/daemon'
import { ensureInstanceStateIdentity } from '@podium/runtime/instance'
import {
  createMachineSupervisorConnection,
  loadSupervisorState,
  type MachineSupervisorConnection,
  saveSupervisorState,
} from '@podium/runtime/machine-supervisor'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { loadIdentity } from '../../apps/daemon/src/identity'
import { reportInventoryToServer } from '../../apps/server/src/test-support/daemon-inventory'
import {
  startTwoMemberInstance,
  type TwoMemberInstance,
} from '../../apps/server/src/test-support/two-member-instance'
import { type DaemonProcessHandle, startDaemonProcess } from './daemon-restart-harness'

const SECRET = 'fixture-secret-value'

let instance: TwoMemberInstance
let child: DaemonProcessHandle | undefined
let supervisor: MachineSupervisorConnection | undefined
let dir: string
let root: string
let machineId: MachineId
let client: Awaited<ReturnType<TwoMemberInstance['as']>>['trpc']

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=person@example.com', ...args], {
    cwd: root,
  })
const store = () => instance.handle.registry.sessionStore

beforeAll(async () => {
  instance = await startTwoMemberInstance()
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'project-setup-')))
  root = join(dir, 'checkout')
  const home = join(dir, 'home')
  const state = join(dir, 'state')
  const bin = join(dir, 'bin')
  for (const path of [join(root, '.podium'), home, state, bin]) mkdirSync(path, { recursive: true })
  writeFileSync(
    join(bin, 'claude'),
    '#!/bin/sh\ncase "$1" in --version) echo "2.1.300 (Claude Code)"; exit 0;; esac\nsleep 60\n',
    { mode: 0o755 },
  )
  writeFileSync(
    join(root, '.podium', 'project.json'),
    JSON.stringify({
      version: 1,
      copy: ['.env'],
      setup: ['cat .env', 'echo ready > installed.txt'],
      test: { command: 'sh check.sh', results: 'junit.xml' },
      teardown: 'echo "$PODIUM_WORKTREE" >> "$PODIUM_MAIN_CHECKOUT/../torn-down.txt"',
    }),
  )
  // One test: it passes while value.txt says 1.
  writeFileSync(
    join(root, 'check.sh'),
    [
      'if [ "$(cat value.txt)" = 1 ]; then fail=; else fail="<failure message=\'not 1\'/>"; fi',
      "echo \"<testsuite><testcase name='is one' classname='value'>$fail</testcase></testsuite>\" > junit.xml",
      '[ -z "$fail" ]',
      '',
    ].join('\n'),
  )
  writeFileSync(join(root, 'value.txt'), '1\n')
  writeFileSync(join(root, '.gitignore'), '.env\ninstalled.txt\njunit.xml\n.worktrees/\n')
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-qm', 'fixture')
  writeFileSync(join(root, '.env'), `TOKEN=${SECRET}\n`)

  ensureInstanceStateIdentity({ instanceId: 'project-setup', dir: state })
  client = (await instance.as('alice')).trpc
  const { code } = await client.machines.pairingCode.mutate({})
  const supervisorState = loadSupervisorState(state)
  supervisorState.assignment = { server: false, agentExecution: true }
  supervisorState.generation = 1
  saveSupervisorState(state, supervisorState)
  supervisor = createMachineSupervisorConnection({
    serverUrl: `ws://127.0.0.1:${instance.handle.port}`,
    stateDir: state,
    state: supervisorState,
    pairCode: code,
    name: 'setup-fixture',
    build: { appVersion: 'fixture', wireSchemaDigest: wireSchemaDigest(), supervisorGeneration: 1 },
    deliveryCaps: [],
    report: () => ({
      server: { policy: 'disabled', state: 'stopped', observedAt: new Date().toISOString() },
      agentExecution: {
        policy: 'enabled',
        state: 'available',
        observedAt: new Date().toISOString(),
      },
    }),
    onGrant: () => {},
    liveDirectory: true,
  })
  supervisor.start()
  expect(await supervisor.waitUntilConnected(15_000)).toBe(true)
  child = await startDaemonProcess({
    dir,
    inheritEnv: false,
    env: {
      PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      NODE_ENV: 'test',
      PODIUM_DEVELOPMENT: '1',
      HOME: home,
      PODIUM_STATE_DIR: state,
      PODIUM_AGENT_HOME: join(dir, 'agent-home'),
      PODIUM_INSTANCE: 'project-setup',
      PODIUM_NO_RELAY: '1',
      XDG_CONFIG_HOME: join(dir, 'xdg-config'),
      XDG_CACHE_HOME: join(dir, 'xdg-cache'),
      XDG_DATA_HOME: join(dir, 'xdg-data'),
    },
    options: {
      serverUrl: `ws://127.0.0.1:${instance.handle.port}`,
      identityDir: state,
      backend: 'none',
      discovery: { background: false, homeDir: home, cachePath: join(dir, 'discovery.db') },
      metrics: { background: false },
      hooks: { port: 0, settingsDir: join(dir, 'hooks') },
      agentRelay: { port: 0 },
    },
  })
  machineId = loadIdentity({ dir: state }).machineId
  await vi.waitFor(
    () => expect(instance.handle.registry.live.machines.linkedHere(machineId)).toBe(true),
    { timeout: 25_000 },
  )
  await store().repos.addRepo(root, machineId)
  // The fixture agent has no login for the machine's own inventory to find.
  await reportInventoryToServer(instance.handle.registry, machineId, {
    os: process.platform,
    arch: process.arch,
    agents: [{ kind: 'claude-code', installed: true, login: { state: 'in' } }],
    tools: [],
    runtimeDrivers: [{ harness: 'claude-code', id: 'claude-pty', family: 'terminal' }],
  })
}, 90_000)

afterAll(async () => {
  await child?.stop()
  supervisor?.close()
  await instance?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const createEffect = async (kind: string, issueId: string, input: object) =>
  await submitNow(client, 'effects.create', {
    id: mintDeviceId('eff_'),
    kind,
    target: { kind: 'issue', id: issueId },
    input,
  })

async function startTask(title: string): Promise<IssueId> {
  const issueId = asIssueId(mintDeviceId('iss_'))
  await createEffect('issue.start', issueId, {
    sessionId: crypto.randomUUID(),
    repoPath: root,
    machineId,
    title,
    description: '',
    defaultAgent: 'claude-code',
  })
  return issueId
}

const recordsOf = async (issueId: IssueId, kind: string) =>
  (await store().effects.listCommandRecords({ target: { kind: 'issue', id: issueId } }, 50)).filter(
    (record) => record.kind === kind,
  )

async function commandEnds(
  issueId: IssueId,
  status: string,
  kind = 'worktree.setup',
  not?: string,
) {
  return await vi.waitFor(
    async () => {
      const [record] = await recordsOf(issueId, kind)
      expect(record?.id).not.toBe(not)
      expect(record?.status).toBe(status)
      return record!
    },
    { timeout: 30_000, interval: 100 },
  )
}

/** A task whose worktree is there already, as a finished start leaves it. */
async function taskWithWorktree(
  title: string,
  name = 'first',
): Promise<{ id: IssueId; worktree: string }> {
  const { crud, reports } = instance.handle.registry.services.issues
  const created = await submitNow<{ id: IssueId }>(client, 'issues.create', {
    repoPath: root,
    title,
    startNow: false,
    machineId,
  })
  const worktree = join(root, '.worktrees', name)
  git('worktree', 'add', '-q', '-b', `issue/${name}`, worktree)
  await crud.update(reports.store.serverWriter, created.id, {
    worktreePath: worktree,
    branch: `issue/${name}`,
  })
  return { id: created.id, worktree }
}

it('waits for approval, runs what was approved, prepares the next worktree before its agent, and tears down', async () => {
  const { id: first, worktree } = await taskWithWorktree('First')
  await createEffect('worktree.setup', first, {})
  const asked = await commandEnds(first, 'failed')
  expect(asked.error?.code).toBe('needs-approval')
  expect(existsSync(join(worktree, '.env'))).toBe(false)
  expect(existsSync(join(worktree, 'installed.txt'))).toBe(false)

  const { review } = asked.result as WorktreeSetupCommandResult
  await createEffect('worktree.setup', first, { approve: review!.hash })
  const done = await commandEnds(first, 'succeeded')
  expect(readFileSync(join(worktree, '.env'), 'utf8')).toContain(SECRET)
  expect(readFileSync(join(worktree, 'installed.txt'), 'utf8')).toBe('ready\n')
  expect(done.result).toMatchObject({
    outcome: 'done',
    copies: [{ path: '.env', state: 'copied' }],
  })
  // `cat .env` printed the secret; the record does not hold it.
  expect(JSON.stringify(done)).not.toContain(SECRET)

  // Approved now: the next task's setup makes its worktree before the agent is launched.
  const second = await startTask('Second')
  await commandEnds(second, 'succeeded')
  const next = (await store().issues.getIssue(second))!.worktreePath!
  expect(readFileSync(join(next, 'installed.txt'), 'utf8')).toBe('ready\n')
  expect(await recordsOf(second, 'worktree.setup')).toHaveLength(1)

  await submitNow(client, 'issues.update', { id: first, patch: { stage: 'done' } })
  await vi.waitFor(() => expect(existsSync(worktree)).toBe(false), {
    timeout: 30_000,
    interval: 100,
  })
  expect(readFileSync(join(dir, 'torn-down.txt'), 'utf8')).toContain('/first')
}, 150_000)

it('runs the approved tests, keeps the result on the task, and says when the code changed', async () => {
  const { id, worktree } = await taskWithWorktree('Tested', 'tested')
  const { gitWorkflow } = instance.handle.registry.services.issues
  const tests = async () => await store().issues.tests.get(id)
  const probed = async () => {
    await gitWorkflow.refreshGitState(id)
    return await tests()
  }
  // This branch changes the definition, so no approval given before covers it.
  const file = join(worktree, '.podium', 'project.json')
  const definition = JSON.parse(readFileSync(file, 'utf8')) as object
  writeFileSync(file, JSON.stringify({ ...definition, setupTimeoutSeconds: 601 }))
  git('-C', worktree, 'commit', '-qam', 'longer setup')
  // The file alone makes the task say that nothing ran.
  expect(await probed()).toMatchObject({ id })
  expect((await tests())?.run).toBeUndefined()

  await createEffect('tests.run', id, {})
  const asked = await commandEnds(id, 'failed', 'tests.run')
  expect(asked.error?.code).toBe('needs-approval')
  expect(existsSync(join(worktree, 'junit.xml'))).toBe(false)
  expect((await tests())?.run).toBeUndefined()
  const { review } = asked.result as TestsRunCommandResult
  await createEffect('tests.run', id, { approve: review!.hash })
  const first = await commandEnds(id, 'succeeded', 'tests.run', asked.id)
  const passed = await tests()
  expect(passed).toMatchObject({
    run: { outcome: 'passed', counts: { passed: 1, failed: 0, skipped: 0 } },
  })
  expect(passed?.run?.commit).toBe(git('rev-parse', 'issue/tested').toString().trim())
  expect((await probed())?.stale).toBeUndefined()

  writeFileSync(join(worktree, 'value.txt'), '2\n')
  expect(await probed()).toMatchObject({ run: { outcome: 'passed' }, stale: true })

  await createEffect('tests.run', id, {})
  const ended = await commandEnds(id, 'failed', 'tests.run', first.id)
  expect(ended.error?.code).toBe('tests-failed')
  const failed = await tests()
  expect(failed).toMatchObject({
    run: {
      outcome: 'failed',
      counts: { passed: 0, failed: 1, skipped: 0 },
      failures: [{ name: 'is one', suite: 'value', message: 'not 1' }],
      uncommitted: true,
    },
  })
  expect(failed?.stale).toBeUndefined()
}, 150_000)
