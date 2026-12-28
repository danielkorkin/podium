/** The two macOS commands behind keep-awake: `caffeinate` holds sleep off, `pmset` reads power. */
import { execFile, spawn } from 'node:child_process'

/** Where this Mac's power comes from; `percent` is absent on a Mac without a battery. */
export interface PowerSource {
  readonly source: 'ac' | 'battery'
  readonly percent?: number
}

/** `pmset -g batt`: the source on the first line, then one line per battery. */
export function parsePower(stdout: string): PowerSource | undefined {
  const drawing = /drawing from '([^']+)'/.exec(stdout)?.[1]
  if (!drawing) return undefined
  const charge = /\t(\d{1,3})%/.exec(stdout)?.[1]
  return {
    // A UPS runs out like a battery does.
    source: drawing === 'AC Power' ? 'ac' : 'battery',
    ...(charge ? { percent: Number(charge) } : {}),
  }
}

export function readPower(): Promise<PowerSource | undefined> {
  return new Promise((resolve) => {
    execFile('/usr/bin/pmset', ['-g', 'batt'], { timeout: 5_000 }, (error, stdout) =>
      resolve(error ? undefined : parsePower(stdout)),
    )
  })
}

/**
 * - `-i` stops idle sleep; the display still turns off (no `-d`, no `-u`).
 * - `-s` asks macOS not to sleep at all. It honours that on AC power only.
 * - `-t` and `-w` end it at whichever comes first, the lease or this daemon: a daemon that
 *   crashed, hung or was killed cannot leave the Mac awake.
 */
export const caffeinateArgs = (leaseMs: number, pid: number): string[] => [
  '-i',
  '-s',
  '-t',
  String(Math.ceil(leaseMs / 1000)),
  '-w',
  String(pid),
]

/** Hold sleep off for one lease. `ended` is called once, with an error if it never started. */
export function startCaffeinate(leaseMs: number, ended: (error?: Error) => void): () => void {
  const child = spawn('/usr/bin/caffeinate', caffeinateArgs(leaseMs, process.pid), {
    stdio: 'ignore',
  })
  child.once('error', ended)
  child.once('exit', () => ended())
  child.unref()
  return () => void child.kill()
}
