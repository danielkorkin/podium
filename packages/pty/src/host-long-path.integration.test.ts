/**
 * POD-115: a named instance whose state folder is too deep for `sun_path` still
 * starts, finds, lists and ends sessions. Real podium-host, no
 * `PODIUM_HOST_SOCKET_DIR`: the product's own choice of folder is under test.
 */
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { asSessionId } from '@podium/model'
import { durableSessionLabel, instanceSocketRuntimeDir } from '@podium/runtime/instance'
import { longestDurableLabelFor, unixSocketPathFits } from '@podium/runtime/unix-socket'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDurableProcess } from './durable-process.js'
import { hostSocketDir, hostSocketPath, killHostSession, spawnHostAgent } from './host.js'
import { resolveHostBin } from './host-bin.js'

const hostAvailable = process.platform !== 'win32' && !!resolveHostBin()

describe.skipIf(!hostAvailable)('sessions of an instance with a deep state folder', () => {
  const KEYS = [
    'PODIUM_INSTANCE',
    'PODIUM_STATE_DIR',
    'PODIUM_HOST_SOCKET_DIR',
    'PODIUM_NO_SCOPE',
    'XDG_RUNTIME_DIR',
  ]
  const saved: Record<string, string | undefined> = {}
  const labels = [
    durableSessionLabel(asSessionId('00000000-0000-4000-8000-000000000115'), 'staging'),
    longestDurableLabelFor('dev'), // an attached client terminal's shape
  ]
  let root = ''
  let state = ''

  beforeAll(() => {
    for (const key of KEYS) saved[key] = process.env[key]
    root = mkdtempSync('/tmp/phl-')
    state = join(root, '.local/state/podium/staging')
    process.env.PODIUM_INSTANCE = 'staging'
    process.env.PODIUM_STATE_DIR = state
    process.env.PODIUM_NO_SCOPE = '1'
    // Stands in for a Mac's missing runtime dir on a Linux host too.
    process.env.XDG_RUNTIME_DIR = state
    delete process.env.PODIUM_HOST_SOCKET_DIR
  })

  afterAll(async () => {
    for (const label of [...labels, 'short']) await killHostSession(label)
    rmSync(instanceSocketRuntimeDir('staging', state), { recursive: true, force: true })
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    rmSync(root, { recursive: true, force: true })
  })

  it('starts, finds, lists and ends them, beside one that fits the state folder', async () => {
    for (const label of labels) {
      expect(unixSocketPathFits(join(hostSocketDir(), `${label}.sock`))).toBe(false)
    }
    for (const label of [...labels, 'short']) {
      const session = await spawnHostAgent({ label, cmd: 'cat', args: [], cols: 80, rows: 24 })
      session.dispose()
    }
    // A fresh composition is what a restarted daemon has: nothing but the sockets.
    const durable = createDurableProcess()
    for (const label of labels) {
      const located = await durable.locate(label, process.env, { waitMs: 5000 })
      expect(located?.socketPath).toBe(hostSocketPath(label))
      expect(statSync(dirname(hostSocketPath(label))).mode & 0o777).toBe(0o700)
      expect(statSync(dirname(dirname(hostSocketPath(label)))).mode & 0o777).toBe(0o700)
    }
    expect(dirname(hostSocketPath('short'))).toBe(hostSocketDir())
    expect(await durable.list()).toEqual(expect.arrayContaining([...labels, 'short']))

    for (const label of labels) {
      await durable.kill(label)
      // The host unlinks its socket just after it answers the kill.
      await expect.poll(() => existsSync(hostSocketPath(label)), { timeout: 8000 }).toBe(false)
    }
  }, 60_000)
})
