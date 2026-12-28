import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { testHarnessContext } from '../../driver/testing/harness-context.js'
import { probeAgentModels } from '../../model-probe.js'
import { parseOpencode2Models } from './model-probe-v2.js'

describe('OpenCode 2 model catalog', () => {
  async function listedEnv(home: string): Promise<Readonly<Record<string, string>>> {
    const context = testHarnessContext({ kind: 'opencode', version: 'opencode v2.6.7', home })
    let env: Readonly<Record<string, string>> = {}
    const exec = vi.fn(async () => '')
    const models = await probeAgentModels('opencode', {
      contexts: { opencode: context },
      opencode2: async (probed) => {
        env = probed.env
        return [{ value: 'test/model', label: 'Model' }]
      },
      exec,
    })
    expect(models).toEqual([{ value: 'test/model', label: 'Model' }])
    expect(exec).not.toHaveBeenCalled()
    return env
  }

  it('reads the login in place and keeps the refresh lock, with the rest moved aside', async () => {
    const home = mkdtempSync(join(tmpdir(), 'podium-opencode2-models-'))
    const data = join(home, '.local', 'share', 'opencode')
    mkdirSync(data, { recursive: true })
    writeFileSync(join(data, 'opencode.db'), '')
    const env = await listedEnv(home)
    expect(env.OPENCODE_DB).toBe(join(data, 'opencode.db'))
    expect(env.XDG_STATE_HOME).toBeUndefined()
    expect(env.XDG_DATA_HOME).toMatch(/podium-models-opencode-/)
    expect(env.XDG_CACHE_HOME).toMatch(/podium-models-opencode-/)
  })

  it('waits for every provider, which come in one at a time', async () => {
    const home = mkdtempSync(join(tmpdir(), 'podium-opencode2-models-'))
    const exe = join(home, 'opencode')
    // The first two model reads miss the second provider, and the plugin list
    // is empty until it is there (2.6.7).
    writeFileSync(
      exe,
      `#!${process.execPath}
const http = require('node:http')
let reads = 0
const server = http.createServer((req, res) => {
  const model = (providerID) => ({ id: 'm', providerID })
  const plugins = req.url === '/api/plugin'
  if (!plugins) reads += 1
  const all = reads >= 2
  const data = plugins ? (all ? [{ id: 'p' }] : []) : [model('one'), ...(all ? [model('two')] : [])]
  res.end(JSON.stringify({ data }))
})
server.listen(0, '127.0.0.1', () =>
  console.log(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port })))
process.stdin.resume().on('end', () => process.exit(0))
`,
      { mode: 0o755 },
    )
    const models = await probeAgentModels('opencode', {
      contexts: {
        opencode: testHarnessContext({ kind: 'opencode', version: '2.6.7', home, executable: exe }),
      },
    })
    expect(models.map(({ value }) => value)).toEqual(['one/m', 'two/m'])
  })

  it('makes no database for a person who has none', async () => {
    const env = await listedEnv(mkdtempSync(join(tmpdir(), 'podium-opencode2-models-')))
    expect(env.OPENCODE_DB).toMatch(/podium-models-opencode-/)
    expect(env.XDG_STATE_HOME).toMatch(/podium-models-opencode-/)
  })
})

describe('OpenCode preview model catalog', () => {
  it('reads named effort variants from enabled models in the v2 API response', () => {
    expect(
      parseOpencode2Models(
        JSON.stringify({
          data: [
            {
              id: 'sonnet',
              providerID: 'anthropic',
              name: 'Sonnet',
              enabled: true,
              variants: [{ id: 'low' }, { id: 'high' }],
            },
            { id: 'hidden', providerID: 'private', enabled: false, variants: [] },
            { id: 'plain', providerID: 'test', variants: [] },
          ],
        }),
      ),
    ).toEqual([
      { value: 'anthropic/sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
      { value: 'test/plain', label: 'test/plain', efforts: [] },
    ])
  })

  it('uses the preview metadata query instead of the unsupported stable CLI flag', async () => {
    const context = testHarnessContext({ kind: 'opencode', version: '0.0.0-beta-18866' })
    const models = [{ value: 'test/model', label: 'Model', efforts: ['low', 'high'] }]
    const opencode2 = vi.fn(async () => models)
    const exec = vi.fn(async () => '')
    expect(
      await probeAgentModels('opencode', {
        contexts: { opencode: context },
        opencode2,
        exec,
        timeoutMs: 9000,
      }),
    ).toEqual(models)
    expect(opencode2).toHaveBeenCalledWith(context, 9000)
    expect(exec).not.toHaveBeenCalled()
  })
})
