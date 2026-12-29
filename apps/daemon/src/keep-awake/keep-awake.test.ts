import type { ObservedAgentState } from '@podium/harness'
import type { HostTemperatureWire, KeepAwakePolicy, SessionId } from '@podium/model'
import { KEEP_AWAKE_SETTING_KEY } from '@podium/protocol/daemon'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStateListener } from '../agent-state/owner'
import type { SettingHandler } from '../settings'
import { createKeepAwake, KEEP_AWAKE_CHECK_MS, KEEP_AWAKE_LEASE_MS, type KeepAwake } from '.'
import { caffeinateArgs, type PowerSource, parsePower } from './caffeinate'
import { lidHoldArgs } from './lid'

const POLICY: KeepAwakePolicy = {
  enabled: true,
  onBattery: false,
  minBatteryPct: 40,
  maxTurnHours: 8,
  lid: false,
  lidMaxHours: 4,
  lidOnBattery: false,
  lidMinBatteryPct: 50,
  lidBatteryMaxHours: 1,
}
const HOUR = 3_600_000
const SESSION = 's1' as SessionId

function world(options: { policy?: KeepAwakePolicy; platform?: NodeJS.Platform } = {}) {
  let policy: KeepAwakePolicy | undefined = options.policy ?? POLICY
  let handler: SettingHandler<unknown> | undefined
  let listener: AgentStateListener | undefined
  const holds: { live: boolean; end: (error?: Error) => void }[] = []
  const w = {
    states: [] as ObservedAgentState[],
    power: { source: 'ac', percent: 90 } as PowerSource | undefined,
    temperature: undefined as HostTemperatureWire | undefined,
    lid: { hold: vi.fn(), release: vi.fn() },
    onStatus: vi.fn(),
    readPower: vi.fn(async () => w.power),
    holds,
    /** How many `caffeinate` processes run now. */
    live: () => holds.filter((hold) => hold.live).length,
    working(since = Date.now()): void {
      const at = new Date(since).toISOString()
      const state: ObservedAgentState = {
        phase: 'working',
        since: at,
        turnStartedAt: at,
        nativeSubagentCount: 0,
      }
      w.states = [state]
      listener?.(SESSION, state, false)
    },
    async setPolicy(next: KeepAwakePolicy | undefined): Promise<void> {
      policy = next
      await handler?.apply(next, {} as never)
      await vi.advanceTimersByTimeAsync(0)
    },
    async after(ms: number): Promise<void> {
      await vi.advanceTimersByTimeAsync(ms)
    },
    keepAwake: undefined as unknown as KeepAwake,
  }
  w.keepAwake = createKeepAwake({
    settings: {
      registerSettingHandler: (key, next) => {
        expect(key).toBe(KEEP_AWAKE_SETTING_KEY)
        handler = next as SettingHandler<unknown>
        return () => {}
      },
      currentSetting: () => policy && { revision: 1, value: policy, actedOnRevision: 1 },
    },
    machineId: () => 'm1',
    agentStates: () => w.states,
    agentState: {
      onChange: (next) => {
        listener = next
        return () => {}
      },
    },
    temperature: () => w.temperature,
    platform: options.platform ?? 'darwin',
    power: w.readPower,
    lid: w.lid,
    onStatus: w.onStatus,
    start: (_leaseMs, ended) => {
      const hold = {
        live: true,
        end: (error?: Error) => {
          hold.live = false
          ended(error)
        },
      }
      holds.push(hold)
      return () => hold.end()
    },
  })
  return w
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('keeping a Mac awake', () => {
  it('holds as soon as an agent works, and only then', async () => {
    const w = world()
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.holds).toHaveLength(0)
    w.working()
    await w.after(0)
    expect(w.live()).toBe(1)
  })

  it('renews the lease before it ends, with one process at a time', async () => {
    const w = world()
    w.working()
    await w.after(KEEP_AWAKE_LEASE_MS * 3)
    expect(w.holds.length).toBeGreaterThan(3)
    expect(w.live()).toBe(1)
  })

  it('starts nothing new once the agents stop, so the lease runs out', async () => {
    const w = world()
    w.working()
    await w.after(0)
    w.states = [{ ...w.states[0]!, phase: 'idle' }]
    await w.after(KEEP_AWAKE_LEASE_MS)
    expect(w.holds).toHaveLength(1)
  })

  it('starts another when caffeinate ended by itself', async () => {
    const w = world()
    w.working()
    await w.after(0)
    w.holds[0]!.end(new Error('killed'))
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.live()).toBe(1)
  })

  it.each<[string, Partial<ReturnType<typeof world>>]>([
    ['the power cable is pulled', { power: { source: 'battery', percent: 90 } }],
    ['the power source cannot be read', { power: undefined }],
    ['the Mac is critically hot', { temperature: { pressure: 'critical' } }],
  ])('lets go at the next check when %s', async (_name, change) => {
    const w = world()
    w.working()
    await w.after(0)
    expect(w.live()).toBe(1)
    Object.assign(w, change)
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.live()).toBe(0)
  })

  it('on battery, holds down to the set charge when that is allowed', async () => {
    const w = world({ policy: { ...POLICY, onBattery: true } })
    w.power = { source: 'battery', percent: 40 }
    w.working()
    await w.after(0)
    expect(w.live()).toBe(1)
    w.power = { source: 'battery', percent: 39 }
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.live()).toBe(0)
  })

  it('does not count a turn older than the limit', async () => {
    const w = world()
    w.working(Date.now() - 8 * HOUR)
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.holds).toHaveLength(0)
  })

  it('lets go at once when turned off, dropped or closed', async () => {
    const w = world()
    w.working()
    await w.after(0)
    await w.setPolicy({ ...POLICY, enabled: false })
    expect(w.live()).toBe(0)
    await w.setPolicy(POLICY)
    expect(w.live()).toBe(1)
    await w.setPolicy(undefined)
    expect(w.live()).toBe(0)
    await w.setPolicy(POLICY)
    expect(w.live()).toBe(1)
    w.keepAwake.close()
    expect(w.live()).toBe(0)
  })

  it('takes no hold when it is turned off while the power is being read', async () => {
    const w = world()
    let answer: (power: PowerSource) => void = () => {}
    w.readPower.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    w.working()
    w.keepAwake.close()
    answer({ source: 'ac' })
    await w.after(0)
    expect(w.holds).toHaveLength(0)
  })

  it('does nothing on another system', async () => {
    const w = world({ platform: 'linux' })
    w.working()
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.readPower).not.toHaveBeenCalled()
    expect(w.holds).toHaveLength(0)
  })
})

describe('what it reports', () => {
  it('follows the agents, and stays awake until the last lease ends', async () => {
    const w = world()
    await w.after(0)
    expect(w.keepAwake.status()).toEqual({ state: 'idle' })
    expect(w.onStatus).not.toHaveBeenCalled()
    w.working()
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.keepAwake.status()).toEqual({ state: 'awake' })
    expect(w.onStatus).toHaveBeenCalledTimes(1)
    w.states = [{ ...w.states[0]!, phase: 'idle' }]
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.keepAwake.status()).toEqual({ state: 'awake' })
    for (const hold of w.holds) if (hold.live) hold.end()
    expect(w.keepAwake.status()).toEqual({ state: 'idle' })
    expect(w.onStatus).toHaveBeenCalledTimes(2)
  })

  it.each<[string, Partial<ReturnType<typeof world>>]>([
    ['on-battery', { power: { source: 'battery', percent: 90 } }],
    ['power-unknown', { power: undefined }],
    ['too-hot', { temperature: { pressure: 'critical' } }],
  ])('says a working agent does not keep it awake: %s', async (blockedBy, change) => {
    const w = world()
    Object.assign(w, change)
    w.working()
    await w.after(0)
    expect(w.keepAwake.status()).toEqual({ state: 'blocked', blockedBy })
    w.states = []
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.keepAwake.status()).toEqual({ state: 'idle' })
  })

  it('names a turn past the limit, and a caffeinate that would not run', async () => {
    const w = world()
    w.working(Date.now() - 8 * HOUR)
    await w.after(0)
    expect(w.keepAwake.status()).toEqual({ state: 'blocked', blockedBy: 'turn-too-long' })
    w.working()
    await w.after(0)
    w.holds[0]!.end(new Error('ENOENT'))
    expect(w.keepAwake.status()).toEqual({ state: 'blocked', blockedBy: 'failed' })
  })

  it('is off without a policy, tells nobody after closing, and is absent off a Mac', async () => {
    const w = world()
    await w.setPolicy({ ...POLICY, enabled: false })
    expect(w.keepAwake.status()).toEqual({ state: 'off' })
    expect(w.onStatus).toHaveBeenCalledTimes(1)
    w.keepAwake.close()
    expect(w.onStatus).toHaveBeenCalledTimes(1)
    const linux = world({ platform: 'linux' })
    linux.working()
    await linux.after(KEEP_AWAKE_CHECK_MS)
    expect(linux.keepAwake.status()).toBeUndefined()
    expect(linux.onStatus).not.toHaveBeenCalled()
  })
})

describe('the lid settings', () => {
  const LID = { ...POLICY, lid: true }
  const lidWorld = async (policy: KeepAwakePolicy, change = {}) => {
    const w = world({ policy })
    w.temperature = { pressure: 'nominal' }
    Object.assign(w, change)
    w.working()
    await w.after(0)
    return w
  }

  it('leaves the lid alone unless asked to', async () => {
    expect((await lidWorld(POLICY)).lid.hold).not.toHaveBeenCalled()
  })

  it('beats at every pass while an agent works, then stops beating', async () => {
    const w = await lidWorld(LID)
    await w.after(KEEP_AWAKE_CHECK_MS)
    expect(w.lid.hold).toHaveBeenCalledTimes(2)
    w.states = [{ ...w.states[0]!, phase: 'idle' }]
    await w.after(KEEP_AWAKE_CHECK_MS * 3)
    expect(w.lid.hold).toHaveBeenCalledTimes(2)
  })

  it.each<[string, KeepAwakePolicy, object]>([
    ['the Mac is hot', LID, { temperature: { pressure: 'serious' } }],
    ['its heat is unknown', LID, { temperature: undefined }],
    ['it is unplugged', { ...LID, onBattery: true }, { power: { source: 'battery', percent: 90 } }],
    [
      'the charge is below the lid limit',
      { ...LID, onBattery: true, lidOnBattery: true },
      { power: { source: 'battery', percent: 49 } },
    ],
  ])('lets the lid put it to sleep when %s, and still stops idle sleep', async (_n, policy, change) => {
    const w = await lidWorld(policy, change)
    expect(w.live()).toBe(1)
    expect(w.lid.hold).not.toHaveBeenCalled()
    expect(w.lid.release).toHaveBeenCalled()
  })

  it('needs "Also on battery" for its own battery setting', async () => {
    const power = { source: 'battery', percent: 90 }
    const without = await lidWorld({ ...LID, lidOnBattery: true }, { power })
    expect(without.lid.hold).not.toHaveBeenCalled()
    const both = await lidWorld({ ...LID, onBattery: true, lidOnBattery: true }, { power })
    expect(both.lid.hold).toHaveBeenCalled()
  })

  it('lets go when turned off', async () => {
    const w = await lidWorld(LID)
    await w.setPolicy({ ...LID, enabled: false })
    expect(w.lid.release).toHaveBeenCalled()
  })

  it('gives the watchdog the limits', () => {
    expect(lidHoldArgs(LID, '/m', false).join(' ')).toBe(
      'lid-hold --marker /m --lease-secs 90 --shut-secs 14400',
    )
    expect(lidHoldArgs({ ...LID, lidOnBattery: true }, '/m', true).join(' ')).toBe(
      'lid-hold --ignore-block --marker /m --lease-secs 90 --shut-secs 14400 --battery-floor 50 --battery-secs 3600',
    )
  })
})

describe('the macOS commands', () => {
  it('reads the power source and charge', () => {
    const battery =
      ' -InternalBattery-0 (id=22544483)\t63%; discharging; 4:10 remaining present: true'
    expect(parsePower(`Now drawing from 'Battery Power'\n${battery}\n`)).toEqual({
      source: 'battery',
      percent: 63,
    })
    expect(parsePower("Now drawing from 'AC Power'\n")).toEqual({ source: 'ac' })
    expect(parsePower('')).toBeUndefined()
  })

  it('ends with the lease or the daemon, and leaves the display alone', () => {
    expect(caffeinateArgs(120_000, 42)).toEqual(['-i', '-s', '-t', '120', '-w', '42'])
  })
})
