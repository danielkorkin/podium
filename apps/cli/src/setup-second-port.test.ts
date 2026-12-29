import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, type PodiumConfig, saveConfig } from '@podium/runtime/config'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runCliSetup } from './cli-setup'
import { checkSecondPort, SECOND_PORT_RISKS } from './setup-second-port'
import { scriptedIO } from './setup-ui'

const prior = process.env.PODIUM_STATE_DIR
let dir: string
let restarts: PodiumConfig[]
let problems: (string | undefined)[]
/** When Podium's own preview port opens, on the test's clock, and what was asked when. */
let opensAt: number
let clock: number
let probes: [number, string][]
let checkedAt: number[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'setup-second-port-'))
  process.env.PODIUM_STATE_DIR = dir
  restarts = []
  problems = []
  opensAt = 0
  clock = 0
  probes = []
  checkedAt = []
  saveConfig({
    ...loadConfig(),
    mode: 'all-in-one',
    persistence: 'systemd',
    networkOption: 'manual',
    publicUrl: 'https://podium.example',
  })
})
afterEach(() => {
  if (prior === undefined) delete process.env.PODIUM_STATE_DIR
  else process.env.PODIUM_STATE_DIR = prior
  rmSync(dir, { recursive: true, force: true })
})
const run = async (...answers: unknown[]) => {
  const scripted = scriptedIO(['second-port', ...answers])
  await runCliSetup(scripted.io, 18_787, {
    secondPort: {
      restart: async () => void restarts.push(loadConfig()),
      check: async () => {
        checkedAt.push(clock)
        return problems.shift()
      },
      listens: async (port, origin) => {
        probes.push([port, origin])
        return clock >= opensAt
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      },
      freePort: async (from) => from,
    },
  })
  return scripted.output.join('\n')
}

describe('the second port in podium setup', () => {
  it('is on only after the risks were read, the proxy was prepared and the check passed', async () => {
    const before = loadConfig()
    expect(await run(false)).toContain(SECOND_PORT_RISKS)
    await run(true, '8443', false)
    expect([loadConfig(), restarts]).toEqual([before, []])
    const said = await run(true, '8443', true)
    expect(said).toContain('http://127.0.0.1:18807')
    expect(said).toContain('on, at https://podium.example:8443')
    expect(restarts).toHaveLength(1)
    expect(loadConfig()).toMatchObject({
      preview: { secondPort: 8443, port: 18_807 },
      signInCookies: 'http-only',
    })
  })

  it('is off again when the check fails, and keeps the name of the sign-in', async () => {
    problems = ['No answer.', 'Still none.']
    expect(await run(true, '8443', true, true, false)).toContain('Still none.')
    expect(loadConfig().preview?.secondPort).toBeUndefined()
    expect(loadConfig().signInCookies).toBe('http-only')
    expect(restarts.map((config) => config.preview?.secondPort)).toEqual([8443, undefined])
  })

  it('asks the proxy at once when Podium listens already', async () => {
    await run(true, '8443', true)
    expect(probes).toEqual([[18_807, 'https://podium.example:8443']])
    expect(checkedAt).toEqual([0])
  })

  it('waits for Podium to listen before it asks the proxy', async () => {
    opensAt = 750
    const said = await run(true, '8443', true)
    expect(said).toContain('on, at https://podium.example:8443')
    expect(checkedAt).toEqual([750])
    expect(restarts).toHaveLength(1)
  })

  it('says that Podium does not listen, and does not blame the proxy', async () => {
    opensAt = Number.POSITIVE_INFINITY
    const said = await run(true, '8443', true, false)
    expect(said).toContain('Podium itself does not listen on its preview port 18807')
    expect(said).not.toContain('does not reach')
    expect([clock, checkedAt]).toEqual([15_000, []])
    expect(loadConfig().preview?.secondPort).toBeUndefined()
  })

  it('waits again on "Check again"', async () => {
    opensAt = 15_500
    expect(await run(true, '8443', true, true)).toContain('on, at https://podium.example:8443')
    expect(checkedAt).toEqual([15_500])
    expect(restarts).toHaveLength(1)
  })

  it('is turned off here, without a browser', async () => {
    await run(true, '8443', true)
    await run(true)
    expect(loadConfig().preview).toEqual({ port: 18_807 })
    expect(loadConfig().signInCookies).toBe('http-only')
  })

  it('is refused where it cannot work', async () => {
    const at = async (config: Partial<PodiumConfig>) => {
      const kept = loadConfig()
      saveConfig({ ...kept, ...config })
      const said = await run(true, '8443', true)
      expect(loadConfig().preview?.secondPort).toBeUndefined()
      saveConfig(kept)
      return said
    }
    expect(await at({ networkOption: 'cloudflare-tunnel' })).toContain('no second port')
    expect(await at({ preview: { domain: 'previews.example.net' } })).toContain('safer')
    expect(await at({ publicUrl: 'http://localhost:18787' })).toContain('https address')
  })

  it('names the Tailscale command, on a port Funnel has', async () => {
    saveConfig({ ...loadConfig(), networkOption: 'tailscale-funnel' })
    expect(await run(true, '9000', '10000', true)).toContain(
      'tailscale funnel --bg --https=10000 http://127.0.0.1:18807',
    )
  })
})

describe('the check of the addresses', () => {
  const PREVIEW = 'https://podium.example:8443'
  /** A proxy that passes everything on, but for `loses`. */
  const check = async (loses?: 'preview' | 'fetch-headers' | 'guard' | 'size') =>
    await checkSecondPort('https://podium.example', PREVIEW, async (url, headers) => {
      if (url.startsWith(PREVIEW))
        return Response.json({
          podiumPreviewPort: loses !== 'preview',
          browserHeaders: loses === 'fetch-headers' ? null : headers['sec-fetch-site'],
        })
      if (headers.cookie)
        return new Response(null, {
          status: 431,
          headers: loses === 'size' ? {} : { 'podium-cookies-cleared': '1' },
        })
      const own = headers['sec-fetch-site'] === 'same-origin'
      return new Response(null, { status: own || loses === 'guard' ? 200 : 403 })
    })
  it('passes when every protection is there, and says which one is missing', async () => {
    expect(await check()).toBeUndefined()
    expect(await check('preview')).toContain('does not reach')
    expect(await check('fetch-headers')).toContain('Sec-Fetch')
    expect(await check('guard')).toContain('did not refuse')
    expect(await check('size')).toContain('1 MB')
  })
})
