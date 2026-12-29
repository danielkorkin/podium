/** ONE RUN OF A COMMAND MONITOR (POD-161), with real shells: the limits the machine holds to. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MONITOR_RUN_OUTPUT_BYTES,
  MONITOR_RUN_TIMEOUT_MS,
  type MonitorRunCommandResult,
} from '@podium/protocol/daemon'
import { afterEach, describe, expect, it } from 'vitest'
import { plainCommandEnv } from '../project-commands/env'
import { monitorRunCommand } from './monitor-run-command'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
const newFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), 'monitor-run-'))
  folders.push(folder)
  return folder
}

async function run(
  command: string,
  opts: { folder?: string; timeoutMs?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {},
) {
  const kind = monitorRunCommand({
    env: async () => opts.env ?? { PATH: process.env.PATH },
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
  })
  return await kind.run({ monitorId: 'sub_1', folder: opts.folder ?? newFolder(), command }, {
    signal: opts.signal ?? new AbortController().signal,
  } as never)
}
const resultOf = (end: Awaited<ReturnType<typeof run>>) =>
  (end as { result: MonitorRunCommandResult }).result

describe.skipIf(process.platform === 'win32')('monitor.run on the machine', () => {
  it('runs the line in its folder and says how it ended', async () => {
    const folder = newFolder()
    const end = await run('touch here; echo out; echo err >&2; exit 3', { folder })
    expect(end).toMatchObject({ state: 'succeeded', result: { exitCode: 3 } })
    expect(resultOf(end).output).toBe('out\nerr')
    expect(existsSync(join(folder, 'here'))).toBe(true)
  })

  it('has the same hash for the same output, and another for another', async () => {
    const [a, b, c] = [await run('echo one'), await run('echo one'), await run('echo two')]
    expect(resultOf(a).sha256).toBe(resultOf(b).sha256)
    expect(resultOf(a).sha256).not.toBe(resultOf(c).sha256)
  })

  it('keeps the last 16 KB of the output, and sees a change before them', async () => {
    const long = (first: string) =>
      `echo ${first}; i=0; while [ $i -lt 1000 ]; do echo "line $i é padding padding"; i=$((i+1)); done`
    const [a, b] = [await run(long('one')), await run(long('two'))]
    const { output, truncated, sha256 } = resultOf(a)
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(MONITOR_RUN_OUTPUT_BYTES)
    expect(Buffer.byteLength(output)).toBeGreaterThan(MONITOR_RUN_OUTPUT_BYTES - 8)
    expect(output.endsWith('line 999 é padding padding')).toBe(true)
    expect(truncated).toBe(true)
    expect(resultOf(b).output).toBe(output)
    expect(resultOf(b).sha256).not.toBe(sha256)
  })

  it('stops the line at the time limit, with all it started', async () => {
    expect(MONITOR_RUN_TIMEOUT_MS).toBe(60_000)
    const folder = newFolder()
    const end = await run('(sleep 1; touch late) & echo begun; sleep 30', {
      folder,
      timeoutMs: 300,
    })
    expect(end).toMatchObject({ state: 'succeeded', result: { timedOut: true, output: 'begun' } })
    expect(resultOf(end).exitCode).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    expect(existsSync(join(folder, 'late'))).toBe(false)
  })

  it('leaves nothing running after a line that ended', async () => {
    const folder = newFolder()
    await run('(sleep 1; touch late) >/dev/null 2>&1 & echo done', { folder })
    await new Promise((resolve) => setTimeout(resolve, 1_200))
    expect(existsSync(join(folder, 'late'))).toBe(false)
  })

  it('runs nothing in a folder that is not there, or once it is cancelled', async () => {
    expect(await run('echo x', { folder: '/not/there' })).toEqual({
      state: 'failed',
      reason: 'no-folder',
    })
    expect(await run('echo x', { signal: AbortSignal.abort() })).toEqual({ state: 'cancelled' })
  })

  it('is not run again after a daemon restart', () => {
    expect(monitorRunCommand({ env: async () => ({}) }).onRestart).toBe('unknown')
  })

  it("gets the person's shell environment and none of Podium's variables", async () => {
    const harnessRuntime = {
      commandEnvironment: async () => ({ env: { FROM_SHELL: 'yes', PODIUM_TOKEN: 'secret' } }),
    }
    const env = await plainCommandEnv({ harnessRuntime } as never, { PODIUM_HOME: '/x', A: '1' })
    expect(env).toEqual({ A: '1', FROM_SHELL: 'yes' })
  })
})
