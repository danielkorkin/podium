/**
 * A LIVE PREVIEW THROUGH A REAL SERVER AND A REAL DAEMON PROCESS (POD-25): `preview.connect` over
 * the machine's link, the dial through the live directory, and the machine's own reading of its
 * ports (POD-26) before every connection. The app is a separate process working in the checkout.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MachineId } from '@podium/model'
import { wireSchemaDigest } from '@podium/protocol'
import { ensureInstanceStateIdentity } from '@podium/runtime/instance'
import {
  createMachineSupervisorConnection,
  loadSupervisorState,
  type MachineSupervisorConnection,
  saveSupervisorState,
} from '@podium/runtime/machine-supervisor'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { loadIdentity } from '../../apps/daemon/src/identity'
import type { PreviewTarget } from '../../apps/server/src/modules/preview/relay'
import {
  startTwoMemberInstance,
  type TwoMemberInstance,
} from '../../apps/server/src/test-support/two-member-instance'
import { type DaemonProcessHandle, startDaemonProcess } from './daemon-restart-harness'

let instance: TwoMemberInstance
let daemon: DaemonProcessHandle | undefined
let supervisor: MachineSupervisorConnection | undefined
let dir: string
let checkout: string
let elsewhere: string
let machineId: MachineId
const apps: ChildProcess[] = []

const SERVE = `
const server = require('node:http').createServer((request, response) => {
  response.setHeader('connection', 'close')
  response.end(process.cwd() + ' ' + request.headers.host)
})
server.listen(Number(process.argv[1]), '127.0.0.1', () => console.log(server.address().port))
`
/** A dev server working in `cwd`. */
async function serve(cwd: string, port = 0): Promise<{ port: number; stop(): Promise<void> }> {
  const child = spawn('node', ['-e', SERVE, String(port)], {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  apps.push(child)
  const line = await new Promise<string>((said, failed) => {
    child.stdout?.once('data', (data) => said(String(data)))
    child.once('exit', () => failed(new Error('the app did not start')))
  })
  return {
    port: Number(line),
    stop: () =>
      new Promise((stopped) => {
        child.once('exit', () => stopped())
        child.kill()
      }),
  }
}

beforeAll(async () => {
  instance = await startTwoMemberInstance()
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'preview-relay-')))
  checkout = join(dir, 'checkout')
  elsewhere = join(dir, 'elsewhere')
  const home = join(dir, 'home')
  const state = join(dir, 'state')
  for (const path of [checkout, elsewhere, home, state]) mkdirSync(path, { recursive: true })
  ensureInstanceStateIdentity({ instanceId: 'preview-relay', dir: state })
  const { code } = await (await instance.as('alice')).trpc.machines.pairingCode.mutate({})
  const supervisorState = loadSupervisorState(state)
  supervisorState.assignment = { server: false, agentExecution: true }
  supervisorState.generation = 1
  saveSupervisorState(state, supervisorState)
  const serverUrl = `ws://127.0.0.1:${instance.handle.port}`
  supervisor = createMachineSupervisorConnection({
    serverUrl,
    stateDir: state,
    state: supervisorState,
    pairCode: code,
    name: 'preview-fixture',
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
  daemon = await startDaemonProcess({
    dir,
    inheritEnv: false,
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      NODE_ENV: 'test',
      PODIUM_DEVELOPMENT: '1',
      HOME: home,
      PODIUM_STATE_DIR: state,
      PODIUM_AGENT_HOME: join(dir, 'agent-home'),
      PODIUM_INSTANCE: 'preview-relay',
      PODIUM_NO_RELAY: '1',
      XDG_CONFIG_HOME: join(dir, 'xdg-config'),
      XDG_CACHE_HOME: join(dir, 'xdg-cache'),
      XDG_DATA_HOME: join(dir, 'xdg-data'),
    },
    options: {
      serverUrl,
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
}, 90_000)

afterAll(async () => {
  for (const app of apps) app.kill()
  await daemon?.stop()
  supervisor?.close()
  await instance?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const open = (port: number, chosen: PreviewTarget['chosen']) =>
  instance.handle.previews.open(
    { machineId, port, chosen, origin: 'https://abc.preview.example' },
    { maintain: async () => true },
  )
const read = async (tunnel: Awaited<ReturnType<typeof open>>): Promise<string> => {
  const { body } = await tunnel.fetch({ method: 'GET', path: '/', headers: [] })
  return await new Response(body).text()
}

it("serves the checkout's own app, and stops when another program takes its port", async () => {
  const app = await serve(checkout)
  const tunnel = await open(app.port, { how: 'detected', checkout })
  expect(await read(tunnel)).toBe(`${checkout} localhost:${app.port}`)
  await app.stop()
  const other = await serve(elsewhere, app.port)
  await expect(read(tunnel)).rejects.toMatchObject({ code: 'port-refused' })
  tunnel.close()
  await expect(open(other.port, { how: 'detected', checkout })).rejects.toMatchObject({
    reason: 'refused',
  })
  // A person may still name it.
  const typed = await open(other.port, { how: 'typed' })
  expect(await read(typed)).toContain(elsewhere)
  typed.close()
})

it("refuses Podium's own ports, also when a person types them", async () => {
  // Of the server this daemon belongs to, and of the daemon process itself.
  const lsof = await new Promise<string>((done) => {
    const child = spawn('lsof', [
      '-nP',
      '-a',
      '-p',
      String(daemon?.pid),
      '-iTCP',
      '-sTCP:LISTEN',
      '-Fn',
    ])
    let out = ''
    child.stdout.on('data', (data) => {
      out += String(data)
    })
    child.once('close', () => done(out))
    child.once('error', () => done(out))
  })
  const own = [...lsof.matchAll(/^n.*:(\d+)$/gm)].map((match) => Number(match[1]))
  expect(own.length).toBeGreaterThan(0)
  for (const port of [instance.handle.port, ...own])
    for (const chosen of [{ how: 'typed' }, { how: 'detected', checkout }] as const)
      await expect(open(port, chosen), `port ${port}`).rejects.toMatchObject({
        reason: 'refused',
        message: `Port ${port} is one of Podium's own, so it cannot be previewed.`,
      })
})

it('is shown to the person who opened it, at an address of its own, until they sign out', async () => {
  const alice = await instance.as('alice')
  const { trpc } = alice
  await instance.handle.registry.sessionStore.repos.addRepo(checkout, machineId)
  const app = await serve(checkout)
  const input = { machineId, root: checkout, port: app.port, how: 'detected' } as const
  const opened = await trpc.previews.open.mutate(input)
  if (!opened.ok) throw new Error(opened.message)
  const address = new URL(opened.url)
  const get = async (host: string) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/`, { headers: { host } })
    return { status: response.status, text: await response.text(), headers: response.headers }
  }
  const page = await get(address.host)
  expect(page).toMatchObject({ status: 200, text: `${checkout} localhost:${app.port}` })
  expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'self'")
  expect(page.headers.get('referrer-policy')).toBe('same-origin')
  expect((await get(`localhost:${address.port}`)).status).toBe(404)

  // Somebody else on this Podium, who may not use Alice's machine.
  const bob = await instance.as('bob')
  expect(await bob.trpc.previews.open.mutate(input)).toMatchObject({ reason: 'no-access' })

  expect((await alice.fetch('/auth/logout', { method: 'POST' })).status).toBe(200)
  expect(await get(address.host)).toMatchObject({ status: 404 })
})
