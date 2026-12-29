/** A paired machine with a real daemon process, for the tests of live previews (POD-25, POD-24). */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { MachineId } from '@podium/model'
import { wireSchemaDigest } from '@podium/protocol'
import { ensureInstanceStateIdentity } from '@podium/runtime/instance'
import {
  createMachineSupervisorConnection,
  loadSupervisorState,
  saveSupervisorState,
} from '@podium/runtime/machine-supervisor'
import { loadIdentity } from '../../apps/daemon/src/identity'
import type { TwoMemberInstance } from '../../apps/server/src/test-support/two-member-instance'
import { startDaemonProcess } from './daemon-restart-harness'

export interface PreviewMachine {
  readonly machineId: MachineId
  /** The daemon's process. */
  readonly pid: number
  stop(): Promise<void>
}

/** Alice's machine, with all its state under `dir`. */
export async function startPreviewMachine(
  instance: TwoMemberInstance,
  dir: string,
): Promise<PreviewMachine> {
  const home = join(dir, 'home')
  const state = join(dir, 'state')
  for (const path of [home, state]) mkdirSync(path, { recursive: true })
  ensureInstanceStateIdentity({ instanceId: 'preview-relay', dir: state })
  const { code } = await (await instance.as('alice')).trpc.machines.pairingCode.mutate({})
  const supervisorState = loadSupervisorState(state)
  supervisorState.assignment = { server: false, agentExecution: true }
  supervisorState.generation = 1
  saveSupervisorState(state, supervisorState)
  const serverUrl = `ws://127.0.0.1:${instance.handle.port}`
  const observed = () => ({ observedAt: new Date().toISOString() })
  const supervisor = createMachineSupervisorConnection({
    serverUrl,
    stateDir: state,
    state: supervisorState,
    pairCode: code,
    name: 'preview-fixture',
    build: { appVersion: 'fixture', wireSchemaDigest: wireSchemaDigest(), supervisorGeneration: 1 },
    deliveryCaps: [],
    report: () => ({
      server: { policy: 'disabled', state: 'stopped', ...observed() },
      agentExecution: { policy: 'enabled', state: 'available', ...observed() },
    }),
    onGrant: () => {},
    liveDirectory: true,
  })
  supervisor.start()
  if (!(await supervisor.waitUntilConnected(15_000)))
    throw new Error('the machine did not connect to the server')
  const daemon = await startDaemonProcess({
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
  const { machineId } = loadIdentity({ dir: state })
  const deadline = Date.now() + 25_000
  while (!instance.handle.registry.live.machines.linkedHere(machineId)) {
    if (Date.now() > deadline) throw new Error('the daemon did not reach the server')
    await new Promise((wait) => setTimeout(wait, 50))
  }
  return {
    machineId,
    pid: daemon.pid,
    stop: async () => {
      await daemon.stop()
      supervisor.close()
    },
  }
}
