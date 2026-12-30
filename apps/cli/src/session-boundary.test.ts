import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultInstancePorts } from '@podium/runtime/instance'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { noRelayRefusal, targetsSessionInstance } from './session-boundary'

const OWN = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
let home: string

function root(dir: string, instanceId: string, instanceUuid: string, config: object = {}): string {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'instance.json'),
    JSON.stringify({ version: 2, instanceId, instanceUuid }),
  )
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config))
  return dir
}

/** What the daemon of the default instance gives an agent, plus the switch. */
const agent = (extra: Record<string, string | undefined> = {}) => ({
  HOME: home,
  PODIUM_INSTANCE: 'default',
  PODIUM_SESSION_INSTANCE: 'default',
  PODIUM_INSTANCE_UUID: OWN,
  PODIUM_AGENT_RELAY: 'http://127.0.0.1:45778/session/s1',
  PODIUM_SESSION_RELAY: 'http://127.0.0.1:45778/session/s1',
  PODIUM_NO_RELAY: '1',
  ...extra,
})

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'podium-session-boundary-'))
  root(join(home, '.podium'), 'default', OWN, { mode: 'all-in-one', port: 19_111 })
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('refuses the switch for the instance that runs the session', () => {
  expect(noRelayRefusal(agent())).toContain('PODIUM_NO_RELAY=1 is refused here')
  expect(noRelayRefusal(agent({ PODIUM_PORT: '19555' }))).toBeDefined()
  expect(
    noRelayRefusal(
      agent({ PODIUM_AGENT_RELAY: undefined, PODIUM_ISSUE_RELAY: 'http://127.0.0.1:1/issue/s1' }),
    ),
  ).toBeDefined()
})

it('refuses a session whose own state root is not the default one', () => {
  const dir = root(join(home, 'custom'), 'default', OTHER)
  expect(
    noRelayRefusal(agent({ PODIUM_STATE_DIR: dir, PODIUM_INSTANCE_UUID: OTHER })),
  ).toBeDefined()
})

it('allows a separate instance on its own port', () => {
  expect(noRelayRefusal(agent({ PODIUM_INSTANCE: 'green' }))).toBeUndefined()
  const dir = root(join(home, 'test-state'), 'default', OTHER, { port: 19_222 })
  expect(noRelayRefusal(agent({ PODIUM_STATE_DIR: dir }))).toBeUndefined()
  expect(
    noRelayRefusal(agent({ PODIUM_STATE_DIR: join(home, 'fresh'), PODIUM_PORT: '19333' })),
  ).toBeUndefined()
})

it("refuses another selection that still dials the session's server", () => {
  // PODIUM_PORT is inherited from the daemon, so the instance name alone does not move it.
  expect(noRelayRefusal(agent({ PODIUM_INSTANCE: 'green', PODIUM_PORT: '19111' }))).toBeDefined()
  expect(
    noRelayRefusal(
      agent({ PODIUM_INSTANCE: 'green', PODIUM_PORT: '19111', PODIUM_HOST: '127.0.0.1' }),
    ),
  ).toBeDefined()
  const paired = root(join(home, 'paired'), 'green', OTHER, {
    mode: 'daemon',
    serverUrl: 'ws://127.0.0.1:19111',
  })
  expect(
    noRelayRefusal(agent({ PODIUM_INSTANCE: 'green', PODIUM_STATE_DIR: paired })),
  ).toBeDefined()
})

it("falls back to the instance's derived port when its state root is not found", () => {
  const moved = { HOME: join(home, 'elsewhere') }
  const port = String(defaultInstancePorts('default').server)
  expect(noRelayRefusal(agent({ ...moved, PODIUM_PORT: port }))).toBeDefined()
  expect(noRelayRefusal(agent({ ...moved, PODIUM_PORT: '19333' }))).toBeUndefined()
})

it('compares names for a session from before the instance id was passed on', () => {
  const old = { PODIUM_INSTANCE_UUID: undefined }
  expect(noRelayRefusal(agent(old))).toBeDefined()
  expect(noRelayRefusal(agent({ ...old, PODIUM_INSTANCE: 'green' }))).toBeUndefined()
})

it('leaves everyone else alone', () => {
  // A shell session is the person: it has no agent relay.
  expect(noRelayRefusal(agent({ PODIUM_AGENT_RELAY: undefined }))).toBeUndefined()
  expect(noRelayRefusal({ HOME: home, PODIUM_NO_RELAY: '1' })).toBeUndefined()
  // Without the switch the relay is used, and the hint can still ask where a command goes.
  expect(noRelayRefusal(agent({ PODIUM_NO_RELAY: undefined }))).toBeUndefined()
  expect(targetsSessionInstance(agent({ PODIUM_NO_RELAY: undefined }))).toBe(true)
})
