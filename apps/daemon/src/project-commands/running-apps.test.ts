/** A PROJECT'S APP (POD-16) on a real checkout with real processes: allowed, started, stopped. */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProjectCommandsGrant } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectCommandEnv } from './env'
import { RunningApps } from './running-apps'

const NONE: ProjectCommandsGrant = { approved: [] }
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
let root: string
let apps: RunningApps
let file: string
const daemon = () => new RunningApps({ env: async () => process.env, file })
const written = () => JSON.parse(readFileSync(file, 'utf8')) as { pid: number }[]

const define = (value: object): void =>
  writeFileSync(join(root, '.podium/project.json'), JSON.stringify({ version: 1, ...value }))
const act = (action: 'read' | 'start' | 'stop', grant = NONE) =>
  apps.act({ root, mainCheckout: root, action, grant })
async function allowed(): Promise<ProjectCommandsGrant> {
  const answer = await act('read')
  if (answer.state !== 'needs-approval') throw new Error(`nothing to approve: ${answer.state}`)
  return { approved: [answer.review.hash] }
}

describe.skipIf(process.platform === 'win32')('a project’s app', () => {
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'running-apps-')))
    execFileSync('git', ['-C', root, 'init', '-q'])
    mkdirSync(join(root, '.podium'))
    file = join(root, '.git/running-apps.json')
    apps = daemon()
  })
  afterEach(async () => {
    await apps.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('starts nothing that this person did not allow as it is now', async () => {
    expect(await act('start')).toEqual({ state: 'none' })
    define({ setup: 'true' })
    expect(await act('start')).toEqual({ state: 'none' })
    define({ run: 'sleep 60' })
    expect(await act('start')).toMatchObject({ state: 'needs-approval' })
    const grant = await allowed()
    define({ run: 'sleep 61' })
    expect(await act('start', grant)).toMatchObject({ state: 'needs-approval' })
    writeFileSync(join(root, '.podium/project.json'), '{')
    expect(await act('start', grant)).toMatchObject({ state: 'invalid' })
    expect(apps.running(root)).toBe(false)
  })

  it('runs once, says what it writes without copied secrets, and stops with all it started', async () => {
    writeFileSync(join(root, '.env'), 'TOKEN=very-secret-value\n')
    define({ copy: ['.env'], run: 'cat .env; sleep 60 & echo "child $!"; wait' })
    const grant = await allowed()
    expect(await act('start', grant)).toEqual({ state: 'ready' })
    expect(await act('start', grant)).toEqual({ state: 'ready' })
    await vi.waitFor(() => expect(apps.state(root)?.output).toMatch(/child \d+/))
    const { output, state } = apps.state(root) ?? {}
    expect(state).toBe('running')
    expect(output).toContain('TOKEN=[hidden]')
    expect(output?.match(/child/g)).toHaveLength(2) // The line itself, and what it wrote.
    const child = Number(/^child (\d+)$/m.exec(output ?? '')?.[1])
    const [hint] = apps.hints(root)
    expect([alive(child), alive(hint?.pid ?? 0)]).toEqual([true, true])
    await act('stop')
    expect([alive(child), alive(hint?.pid ?? 0)]).toEqual([false, false])
    expect(apps.state(root)).toBeUndefined()
    expect(apps.hints(root)).toEqual([])
  })

  it('tells how an app ended by itself, and runs it again', async () => {
    define({ run: 'echo broken; exit 3' })
    const grant = await allowed()
    for (const _ of [1, 2]) {
      await act('start', grant)
      await vi.waitFor(() =>
        expect(apps.state(root)).toMatchObject({ state: 'ended', exitCode: 3 }),
      )
      expect(apps.state(root)?.output).toContain('broken')
      expect(apps.running(root)).toBe(false)
    }
  })

  it('ends its apps when the daemon closes, and the next one says that Podium restarted', async () => {
    define({ run: 'sleep 60' })
    const grant = await allowed()
    await act('start', grant)
    await vi.waitFor(() => expect(written()).toHaveLength(1))
    const pid = apps.hints(root)[0]?.pid ?? 0
    await apps.close()
    expect(alive(pid)).toBe(false)
    await act('start', grant)
    expect(apps.running(root)).toBe(false)

    apps = daemon()
    expect(await act('read', grant)).toEqual({ state: 'ready' })
    expect(apps.state(root)).toEqual({ state: 'ended', restarted: true, output: '' })
    await act('start', grant)
    expect(apps.state(root)).toMatchObject({ state: 'running' })
    await act('stop')
    expect(written()).toEqual([])
  })

  it('ends the app of a daemon that was killed, by its process and start time only', async () => {
    define({ run: 'sleep 60 & wait' })
    const grant = await allowed()
    await act('start', grant)
    await vi.waitFor(() => expect(written()).toHaveLength(1))
    const [left] = written()
    const killed = apps // It never closes, as after `kill -9`.
    apps = daemon()
    await act('read', grant)
    expect(alive(left?.pid ?? 0)).toBe(false)
    expect(apps.state(root)).toMatchObject({ state: 'ended', restarted: true })
    await killed.close()

    // The same number, another process. macOS tells start times in whole seconds.
    await new Promise((done) => setTimeout(done, 1_100))
    const other = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
    try {
      writeFileSync(file, JSON.stringify([{ ...left, pid: other.pid }]))
      apps = daemon()
      await act('read', grant)
      expect(alive(other.pid ?? 0)).toBe(true)
      expect(apps.state(root)).toMatchObject({ restarted: true })
    } finally {
      other.kill()
    }
  })

  it('reads a long line without holding the daemon up', async () => {
    define({
      run: `awk 'BEGIN { while (i++ < 120000) printf "x"; print "" }'; printf 'old\\rnew\\n'`,
    })
    await act('start', await allowed())
    await vi.waitFor(() => expect(apps.state(root)?.state).toBe('ended'))
    const before = performance.now()
    const { output = '' } = apps.state(root) ?? {}
    expect(performance.now() - before).toBeLessThan(500)
    expect(output).toMatch(/x\nnew\n$/)
  })

  it('gives the app none of Podium’s own environment', async () => {
    define({ run: 'env' })
    apps = new RunningApps({
      file,
      env: (folders) =>
        projectCommandEnv({} as never, folders, { ...process.env, PODIUM_SESSION_TOKEN: 'inner' }),
    })
    await act('start', await allowed())
    await vi.waitFor(() => expect(apps.state(root)?.state).toBe('ended'))
    const { output = '' } = apps.state(root) ?? {}
    expect(output).toContain(`PODIUM_WORKTREE=${root}`)
    expect(output).not.toContain('PODIUM_SESSION_TOKEN')
  })
})
