/**
 * The daemon's half of "Stay awake with the lid closed" (POD-29, off by default, not recommended).
 *
 * `podium-host lid-hold` sets the kernel's lid switch and clears it again; `lid.rs` in that crate
 * says when. It is a separate process because the switch outlives whoever set it: when this daemon
 * crashes the pipe closes, when it hangs the beats stop, and either way the watchdog clears it.
 *
 * NOT PROVEN with a lid actually shut.
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { createLogger } from '@podium/logger'
import type { HostTemperatureWire, KeepAwakePolicy } from '@podium/model'
import type { PowerSource } from './caffeinate'

const log = createLogger('daemon:keep-awake')

/** Three passes: one slow pass must not let go. */
export const LID_LEASE_MS = 90_000

/** Why the lid may not be overridden although the Mac is held awake, or undefined when it may. */
export function lidBlock(
  policy: KeepAwakePolicy,
  power: PowerSource,
  temperature: HostTemperatureWire | undefined,
): string | undefined {
  if (!policy.lid) return 'lid-off'
  // A shut lid may be a shut bag: unknown heat counts as too much.
  const heat = temperature?.pressure
  if (heat !== 'nominal' && heat !== 'fair') return heat ? 'too-hot' : 'heat-unknown'
  if (power.source === 'ac') return undefined
  if (!policy.lidOnBattery) return 'on-battery'
  if (power.percent === undefined || power.percent < policy.lidMinBatteryPct) return 'battery-low'
  return undefined
}

export const lidHoldArgs = (
  policy: KeepAwakePolicy,
  marker: string,
  ignoreBlock: boolean,
): string[] => [
  'lid-hold',
  ...(ignoreBlock ? ['--ignore-block'] : []),
  '--marker',
  marker,
  '--lease-secs',
  String(LID_LEASE_MS / 1000),
  '--shut-secs',
  String(policy.lidMaxHours * 3600),
  ...(policy.lidOnBattery
    ? [
        '--battery-floor',
        String(policy.lidMinBatteryPct),
        '--battery-secs',
        String(policy.lidBatteryMaxHours * 3600),
      ]
    : []),
]

export interface LidHold {
  /** Start the watchdog, or tell the running one that this daemon still wants it. */
  hold(policy: KeepAwakePolicy): void
  release(): void
}

export function createLidHold(deps: {
  readonly hostBin: () => string | undefined
  /** Exists while the switch may be set; the watchdog writes and removes it. */
  readonly marker: string
}): LidHold {
  let running:
    | { readonly key: string; readonly beat: () => void; readonly end: () => void }
    | undefined
  let clearing = false
  let ignoreBlock = false
  let unsupported = false
  let said = ''

  const say = (reason: string): void => {
    if (reason !== said) log.info('lid watchdog', { reason })
    said = reason
  }

  /** Clear a switch whose watchdog did not live to do it. */
  const recover = (): void => {
    if (clearing || !existsSync(deps.marker)) return
    const bin = deps.hostBin()
    if (!bin) return
    clearing = true
    execFile(bin, ['lid-clear'], { timeout: 5_000 }, (err) => {
      clearing = false
      if (err) log.warn('could not clear the lid switch; this Mac may stay awake', { err })
      else rmSync(deps.marker, { force: true })
    })
  }

  const start = (policy: KeepAwakePolicy, key: string): void => {
    const bin = deps.hostBin()
    if (!bin) return
    // Its own process group, so what stops this daemon's group does not stop it before it cleared.
    const child = spawn(bin, lidHoldArgs(policy, deps.marker, ignoreBlock), {
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
    })
    // A watchdog that just ended closes the pipe under a beat.
    child.stdin.on('error', () => {})
    const mine = { key, beat: () => void child.stdin.write('.'), end: () => void child.stdin.end() }
    running = mine
    const ended = (code: number | null): void => {
      if (running === mine) running = undefined
      const [reason = '', stale] = output.trim().split(' ')
      if (code === 0) ignoreBlock = stale === 'stale'
      // Exit 2 is an older podium-host that does not know the command.
      if (code === 2) unsupported = true
      say(code === 2 ? 'unsupported-host' : reason || `ended-${code}`)
      if (code !== 0 && code !== 3) recover()
    }
    child.once('error', () => ended(null))
    child.once('close', ended)
    child.unref()
    say('started')
  }

  recover()
  return {
    hold(policy) {
      if (clearing || unsupported) return
      const key = JSON.stringify(lidHoldArgs(policy, deps.marker, false))
      if (!running) start(policy, key)
      else if (running.key === key) running.beat()
      // Limits changed: the next pass starts one with the new ones.
      else running.end()
    },
    release: () => running?.end(),
  }
}
