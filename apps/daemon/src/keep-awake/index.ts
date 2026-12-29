/**
 * KEEP A MAC AWAKE WHILE ITS AGENTS WORK (POD-29).
 *
 * The policy is the machine setting `keep-awake`, off by default. While it is on, a pass runs every
 * {@link KEEP_AWAKE_CHECK_MS}, and at once when a first agent starts working. The Mac is held awake
 * only while every one of these is true:
 *
 * - an agent is working, in a turn younger than `maxTurnHours`. A turn older than that is taken for
 *   a stuck one, so a hung agent cannot hold the Mac awake for ever;
 * - it is on AC power, or `onBattery` is on and the charge is at least `minBatteryPct`;
 * - the power source can be read;
 * - macOS does not report critical heat.
 *
 * THE HOLD IS A LEASE. Each `caffeinate` lasts {@link KEEP_AWAKE_LEASE_MS} and is replaced halfway,
 * the new one started before the old one ends. When the last agent stops, the lease is left to run
 * out, which also covers the short gap before a queued message starts the next turn. A failed
 * safeguard ends it at once.
 *
 * WHAT `caffeinate` CANNOT DO: on Apple silicon macOS sleeps when the lid closes, whatever it holds,
 * unless an external display is attached. The policy's `lid` part, off by default and not
 * recommended, goes further through a watchdog process (`./lid`), only while everything above holds.
 * It too is a lease: when the agents stop, the beats stop.
 *
 * {@link KeepAwake.status} says which of this holds now, for the machine's metrics sample.
 */
import type { ObservedAgentState } from '@podium/harness'
import { createLogger } from '@podium/logger'
import type { HostKeepAwakeWire, HostTemperatureWire, KeepAwakePolicy } from '@podium/model'
import { KEEP_AWAKE_SETTING_KEY, KeepAwakeSettingValue } from '@podium/protocol/daemon'
import type { AgentStateOwner } from '../agent-state/owner'
import type { DaemonSettings } from '../settings'
import { type PowerSource, readPower, startCaffeinate } from './caffeinate'
import { type LidHold, lidBlock } from './lid'

const log = createLogger('daemon:keep-awake')

export const KEEP_AWAKE_CHECK_MS = 30_000
export const KEEP_AWAKE_LEASE_MS = 120_000

export interface KeepAwakeDeps {
  readonly settings: Pick<DaemonSettings, 'registerSettingHandler' | 'currentSetting'>
  readonly machineId: () => string
  /** The agent state of each running session. */
  readonly agentStates: () => Iterable<ObservedAgentState | undefined>
  readonly agentState?: Pick<AgentStateOwner, 'onChange'>
  readonly temperature: () => HostTemperatureWire | undefined
  readonly platform?: NodeJS.Platform
  readonly power?: () => Promise<PowerSource | undefined>
  readonly start?: typeof startCaffeinate
  readonly lid?: LidHold
  /** {@link KeepAwake.status} has a new answer. Never called while this is being created. */
  readonly onStatus?: () => void
  readonly now?: () => number
}

export interface KeepAwake {
  /** One pass now (tests and the timer). */
  pass(): Promise<void>
  /** What is done right now, and why not; undefined on a system that is not a Mac. */
  status(): HostKeepAwakeWire | undefined
  close(): void
}

type Block = NonNullable<HostKeepAwakeWire['blockedBy']>

const working = (state: ObservedAgentState | undefined): state is ObservedAgentState =>
  state?.phase === 'working' || state?.phase === 'compacting'

/** Why the Mac may not be held awake although agents work, or undefined when it may. */
export function keepAwakeBlock(
  policy: KeepAwakePolicy,
  power: PowerSource | undefined,
  temperature: HostTemperatureWire | undefined,
): Block | undefined {
  if (!power) return 'power-unknown'
  if (temperature?.pressure === 'critical') return 'too-hot'
  if (power.source === 'ac') return undefined
  if (!policy.onBattery) return 'on-battery'
  if (power.percent === undefined || power.percent < policy.minBatteryPct) return 'battery-low'
  return undefined
}

export function createKeepAwake(deps: KeepAwakeDeps): KeepAwake {
  const now = deps.now ?? Date.now
  const power = deps.power ?? readPower
  const start = deps.start ?? startCaffeinate
  const mac = (deps.platform ?? process.platform) === 'darwin'
  let timer: ReturnType<typeof setInterval> | undefined
  let hold: { readonly startedAt: number; readonly stop: () => void } | undefined
  let running: Promise<void> | undefined
  let again = false
  let agentsWork = false
  let closed = false
  let said = ''
  /** Why an agent that works does not keep this Mac awake, as the last pass found it. */
  let blockedBy: Block | undefined
  let reported: string | undefined

  /** Log a change of what is done and why, never a repeat. */
  const say = (message: string, reason?: string): void => {
    const next = `${message}:${reason ?? ''}`
    if (next === said) return
    said = next
    log.info(message, reason ? { reason } : {})
  }

  const policy = (): KeepAwakePolicy | undefined => {
    if (closed || !mac) return undefined
    const held = deps.settings.currentSetting('machine', deps.machineId(), KEEP_AWAKE_SETTING_KEY)
    const parsed = held && KeepAwakeSettingValue.safeParse(held.value)
    return parsed?.success && parsed.data.enabled ? parsed.data : undefined
  }

  const status = (): HostKeepAwakeWire | undefined => {
    if (!mac) return undefined
    if (!policy()) return { state: 'off' }
    // The lease outlives the last agent by up to two minutes, and the Mac is awake for all of it.
    if (hold) return { state: 'awake' }
    return blockedBy ? { state: 'blocked', blockedBy } : { state: 'idle' }
  }

  const report = (): void => {
    const next = JSON.stringify(status()) ?? ''
    if (reported === undefined || next === reported) return
    reported = next
    deps.onStatus?.()
  }

  const release = (reason: string): void => {
    deps.lid?.release()
    const held = hold
    hold = undefined
    held?.stop()
    say('not keeping this Mac awake', reason)
  }

  const renew = (): void => {
    const at = now()
    // A clock set back must not stretch a lease the system still ends on time.
    if (hold && at >= hold.startedAt && at - hold.startedAt < KEEP_AWAKE_LEASE_MS / 2) return
    const previous = hold
    const next = {
      startedAt: at,
      stop: start(KEEP_AWAKE_LEASE_MS, (err) => {
        if (err) log.warn('could not run caffeinate', { err })
        if (hold !== next) return
        hold = undefined
        if (err) blockedBy = 'failed'
        report()
      }),
    }
    hold = next
    previous?.stop()
    say('keeping this Mac awake while agents work')
  }

  const anyAgentWorks = (cfg: KeepAwakePolicy): boolean => {
    const oldest = now() - cfg.maxTurnHours * 3_600_000
    for (const state of deps.agentStates()) {
      // A time that does not parse compares false: such a turn never holds the Mac awake.
      if (working(state) && Date.parse(state.turnStartedAt ?? state.since) > oldest) return true
    }
    return false
  }

  const passOnce = async (): Promise<void> => {
    const before = policy()
    if (!before) return
    agentsWork = anyAgentWorks(before)
    if (!agentsWork) {
      blockedBy = [...deps.agentStates()].some(working) ? 'turn-too-long' : undefined
      say('letting this Mac sleep', 'no-agent-works')
      return
    }
    const source = await power()
    // The policy may have changed, or the daemon closed, while the power was read.
    const cfg = policy()
    if (!cfg) return
    const block = keepAwakeBlock(cfg, source, deps.temperature())
    if (block || !source) {
      blockedBy = block ?? 'power-unknown'
      release(blockedBy)
      return
    }
    blockedBy = undefined
    renew()
    const lid = lidBlock(cfg, source, deps.temperature())
    if (lid) deps.lid?.release()
    else deps.lid?.hold(cfg)
  }

  const passes = async (): Promise<void> => {
    do {
      again = false
      try {
        await passOnce()
      } catch (err) {
        blockedBy = 'failed'
        release('failed')
        log.warn('a keep-awake pass failed', { err })
      }
      report()
    } while (again)
    running = undefined
  }

  /** A pass asked for while one runs may be about something that one no longer sees: run another. */
  const pass = async (): Promise<void> => {
    if (running) again = true
    else running = passes()
    await running
  }

  const arm = (): void => {
    if (!policy()) {
      clearInterval(timer)
      timer = undefined
      agentsWork = false
      blockedBy = undefined
      if (hold) release('off')
      else deps.lid?.release()
      report()
      return
    }
    if (!timer) {
      timer = setInterval(() => void pass(), KEEP_AWAKE_CHECK_MS)
      timer.unref?.()
    }
    void pass()
    report()
  }

  const unregister = deps.settings.registerSettingHandler(KEEP_AWAKE_SETTING_KEY, {
    schema: KeepAwakeSettingValue,
    apply: () => {
      arm()
      return { outcome: 'done' }
    },
    dropped: () => arm(),
  })
  const unsubscribe = deps.agentState?.onChange((_sessionId, state) => {
    // Only the first agent to start: with one working already, the timer keeps the lease.
    if (timer && !agentsWork && working(state)) void pass()
  })
  // A policy stored before this start applies from now.
  arm()
  reported = JSON.stringify(status()) ?? ''

  return {
    pass,
    status,
    close() {
      closed = true
      // Nobody is left to tell.
      reported = undefined
      arm()
      unregister()
      unsubscribe?.()
    },
  }
}
