import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HarnessContext } from '../../harness-context-types.js'
import { isLocalUrl, ollamaOrigin, readLocalProviders, withLocalProviders } from './local-models.js'

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'podium-local-models-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const put = (path: string, value: unknown) => {
  const file = join(home, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value))
}
const omlxSettings = () =>
  put('.omlx/settings.json', {
    server: { host: '0.0.0.0', port: 8055 },
    auth: { api_key: 'omlx-secret' },
  })

/** Servers by URL; any other address refuses the connection. */
function servers(answers: Record<string, unknown>) {
  const asked: { url: string; authorization: string | null }[] = []
  const request = (async (input: string, init?: RequestInit) => {
    asked.push({ url: input, authorization: new Headers(init?.headers).get('authorization') })
    if (!(input in answers)) throw new TypeError('connection refused')
    return Response.json(answers[input])
  }) as unknown as typeof fetch
  return { request, asked }
}
const OMLX = {
  'http://127.0.0.1:8055/v1/models/status': {
    models: [
      { id: 'org/coder', model_type: 'vlm', max_context_window: 131072, max_tokens: 32768 },
      { id: 'embedder', model_type: 'embedding' },
      { id: 'mislabelled-bert', model_type: 'llm', max_context_window: 512 },
      { id: 'secret-draft', model_type: 'llm', is_hidden: true },
    ],
  },
}
const read = (answers: Record<string, unknown>, env = {}, previous = {}) =>
  readLocalProviders({ home, env }, previous, servers(answers).request)

describe('readLocalProviders', () => {
  it('has nothing on a machine without local servers', async () => {
    expect(await read({})).toEqual({})
  })

  it('reads oMLX at the address and with the key of its own settings', async () => {
    omlxSettings()
    const { request, asked } = servers(OMLX)
    const { omlx } = await readLocalProviders({ home, env: {} }, {}, request)
    expect(omlx).toEqual({
      npm: '@ai-sdk/openai-compatible',
      name: 'oMLX',
      options: { baseURL: 'http://127.0.0.1:8055/v1', apiKey: 'omlx-secret' },
      models: {
        'org/coder': {
          name: 'org/coder',
          tool_call: true,
          modalities: { input: ['text', 'image'], output: ['text'] },
          attachment: true,
          limit: { context: 131072, output: 32768 },
        },
      },
    })
    // The key goes to oMLX only.
    expect(asked.filter((ask) => ask.authorization).map((ask) => ask.url)).toEqual([
      'http://127.0.0.1:8055/v1/models/status',
    ])
  })

  it('lists Ollama’s chat models with the context it is set to serve', async () => {
    const { ollama } = await read(
      {
        'http://127.0.0.1:9999/api/tags': { models: [{ model: 'qwen:7b' }] },
        'http://127.0.0.1:9999/api/show': {
          capabilities: ['completion', 'tools'],
          model_info: { 'qwen.context_length': 262144 },
          serving_context_length: 64000,
        },
      },
      { OLLAMA_HOST: '0.0.0.0:9999' },
    )
    expect(ollama?.models).toMatchObject({
      'qwen:7b': { tool_call: true, limit: { context: 64000, output: 8192 } },
    })
  })

  it('takes LM Studio’s language models', async () => {
    const { lmstudio } = await read({
      'http://127.0.0.1:1234/api/v1/models': {
        models: [
          {
            type: 'llm',
            key: 'gemma',
            max_context_length: 131072,
            loaded_instances: [{ config: { context_length: 32768 } }],
          },
          { type: 'embedding', key: 'nomic' },
        ],
      },
    })
    expect(lmstudio?.models).toMatchObject({ gemma: { limit: { context: 32768 } } })
    expect(Object.keys(lmstudio?.models as object)).toEqual(['gemma'])
  })

  it('keeps a server that stopped answering, and drops one that was removed', async () => {
    omlxSettings()
    const before = await read(OMLX)
    expect(await read({}, {}, before)).toEqual(before)
    rmSync(join(home, '.omlx'), { recursive: true })
    expect(await read({}, {}, before)).toEqual({})
  })

  it('carries the person’s local providers, in either version’s shape, and no other', async () => {
    put('.config/opencode/opencode.json', {
      provider: {
        box: { options: { baseURL: 'http://192.168.1.5:8080/v1', apiKey: '{file:./box.key}' } },
        hosted: { options: { baseURL: 'https://llm.example.com/v1', apiKey: 'theirs' } },
      },
      providers: {
        vllm: {
          package: 'aisdk:@ai-sdk/openai-compatible',
          settings: { baseURL: 'http://localhost:8000/v1' },
          models: { m: { modelID: 'org/m', capabilities: { tools: true } } },
        },
      },
    })
    const found = await read({})
    expect(Object.keys(found)).toEqual(['box', 'vllm'])
    expect(found.box?.options).toMatchObject({
      apiKey: `{file:${join(home, '.config/opencode/box.key')}}`,
    })
    expect(found.vllm).toMatchObject({
      npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'http://localhost:8000/v1' },
      models: { m: { id: 'org/m', tool_call: true } },
    })
  })

  it('keeps the person’s model settings, with the key that works now', async () => {
    omlxSettings()
    put('.config/opencode/opencode.json', {
      provider: {
        omlx: {
          options: { baseURL: 'http://localhost:8055/v1', apiKey: 'old' },
          models: { 'org/coder': { name: 'My coder' } },
        },
      },
    })
    const { omlx } = await read(OMLX)
    expect(omlx).toMatchObject({
      options: { apiKey: 'omlx-secret' },
      models: { 'org/coder': { name: 'My coder', limit: { context: 131072 } } },
    })
  })

  it('does not mix in a person’s provider of the same name on another server', async () => {
    put('.config/opencode/opencode.json', {
      provider: { ollama: { options: { baseURL: 'https://ollama.example.com/v1' } } },
    })
    expect(
      await read({ 'http://127.0.0.1:11434/api/tags': { models: [{ model: 'qwen:7b' }] } }),
    ).toEqual({})
  })
})

describe('withLocalProviders', () => {
  const context = (kind: string, env = {}) =>
    ({ installation: { kind }, home, env, roots: {} }) as unknown as HarnessContext
  const providers = {
    omlx: {
      options: { baseURL: 'http://127.0.0.1:8055/v1', apiKey: 'omlx-secret', headers: { X: 'h' } },
    },
  }

  it('names each key by an owner-only file, never in the config commands inherit', () => {
    const env = withLocalProviders(context('opencode'), providers, join(home, 'keys')).env
    const raw = env.OPENCODE_CONFIG_CONTENT ?? ''
    expect(raw).not.toContain('omlx-secret')
    const key = JSON.parse(raw).provider.omlx.options.apiKey.slice('{file:'.length, -1)
    expect(readFileSync(key, 'utf8')).toBe('omlx-secret')
    if (process.platform !== 'win32') expect(statSync(key).mode & 0o777).toBe(0o600)
  })

  it('keeps the inline config that is there, and its own provider of the same name', () => {
    const own = { instructions: ['a.md'], provider: { omlx: { name: 'Mine' } } }
    const env = withLocalProviders(
      context('opencode', { OPENCODE_CONFIG_CONTENT: JSON.stringify(own) }),
      { ...providers, ollama: {} },
      join(home, 'keys'),
    ).env
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '')).toEqual({
      instructions: ['a.md'],
      provider: { omlx: { name: 'Mine' }, ollama: { options: {} } },
    })
  })

  it('leaves other harnesses and an empty list alone', () => {
    const codex = context('codex')
    expect(withLocalProviders(codex, providers, home)).toBe(codex)
    const opencode = context('opencode')
    expect(withLocalProviders(opencode, {}, home)).toBe(opencode)
  })
})

it.each([
  [undefined, 'http://127.0.0.1:11434'],
  ['0.0.0.0', 'http://127.0.0.1:11434'],
  [':8080', 'http://127.0.0.1:8080'],
  ['gpu.local:80', 'http://gpu.local:80'],
  ['https://gpu.example.com', 'https://gpu.example.com:443'],
  ['http://[::1]:5000', 'http://[::1]:5000'],
])('OLLAMA_HOST %s is %s', (value, origin) => expect(ollamaOrigin(value)).toBe(origin))

it.each([
  ['http://localhost:1/v1', true],
  ['http://172.20.0.2', true],
  ['http://[::1]:1', true],
  ['http://172.40.0.2', false],
  ['https://10.example.com', false],
  ['not a url', false],
])('%s is local: %s', (url, local) => expect(isLocalUrl(url)).toBe(local))
