/**
 * MODELS SERVED BY THIS MACHINE OR ITS NETWORK, FOR OPENCODE (POD-273).
 *
 * OpenCode 2 finds Ollama, LM Studio and vLLM by itself, at their default addresses and
 * without a key. This adds what that leaves out, on every version:
 *
 * - oMLX, whose address and key are in its own settings file;
 * - Ollama where `OLLAMA_HOST` puts it, and Ollama and LM Studio for OpenCode 1.x;
 * - the local providers in the person's own `opencode.json`, with their keys. The Podium home's
 *   copy of that file has no keys, and is as old as its last fill (`home.ts`).
 *
 * They reach OpenCode in its inline config, on the context every launch, one-shot run and model
 * listing starts from. No file of the person's or of the home's is written. The agent's commands
 * inherit that config, so each key sits in an owner-only file the config names (`mcp.ts`).
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { HarnessContext } from '../../harness-context-types.js'
import { type HarnessEnvironment, selectedRoot } from '../../manifest.js'
import { isRecord } from '../shared/json-util.js'
import { parseJsonc } from './home.js'
import { OPENCODE_CONFIG_ENV } from './mcp.js'

/** Whose settings are read: the account's home folder and the machine's command environment. */
export interface LocalModelScope {
  readonly home: string
  readonly env: HarnessEnvironment
}

/** OpenCode's `provider` block, keys included: held in memory, never written or logged as it is. */
export type LocalProviders = Readonly<Record<string, Readonly<Record<string, unknown>>>>

interface LocalModel {
  id: string
  name?: string
  /** Tokens the server accepts in one request, when it says. */
  context?: number
  output?: number
  tools?: boolean
  vision?: boolean
}

interface LocalServer {
  /** OpenCode's own id for the provider, and the one the vendor's `launch opencode` writes. */
  id: string
  name: string
  origin: string
  apiKey?: string
  models(get: GetJson): Promise<LocalModel[]>
}

type GetJson = (path: string, body?: unknown) => Promise<unknown>

/** A server on this machine answers at once or is not running. */
const ANSWER_WITHIN_MS = 2_000
const OPENAI_COMPATIBLE = '@ai-sdk/openai-compatible'
/** OpenCode takes a context limit only beside an output limit. */
const DEFAULT_OUTPUT_TOKENS = 8_192
/** Below this no agent's instructions fit. Servers list embedding models as chat models: oMLX
 *  reports a BERT with 512 tokens as `llm`. */
const SMALLEST_CONTEXT = 4_096

/** Whether sessions of this harness can use {@link LocalProviders}. */
export function takesLocalModels(kind: string): boolean {
  return kind === 'opencode'
}

/**
 * The local providers as they are now. A server that does not answer keeps what it had in
 * `previous`: a session started while it restarts still names its model, and OpenCode then says
 * that the server cannot be reached.
 */
export async function readLocalProviders(
  scope: LocalModelScope,
  previous: LocalProviders = {},
  request: typeof fetch = fetch,
): Promise<LocalProviders> {
  const configured = configuredProviders(scope)
  const providers: Record<string, Record<string, unknown>> = {}
  for (const [id, provider] of Object.entries(configured)) {
    if (isLocalUrl(baseUrlOf(provider))) providers[id] = provider
  }
  await Promise.all(
    localServers(scope).map(async (server) => {
      const own = configured[server.id]
      const ownUrl = own && baseUrlOf(own)
      // Their provider of this name is another server: it is not mixed with this one.
      if (ownUrl && originOf(ownUrl) !== originOf(server.origin)) return
      let found: Record<string, unknown> | undefined
      try {
        found = providerFor(server, await server.models(getJson(server, request)))
      } catch {
        const before = previous[server.id]
        if (before && originOf(baseUrlOf(before) ?? '') === originOf(server.origin)) {
          found = { ...before }
        }
      }
      if (!found) return
      providers[server.id] = own ? withOwn(found, own) : found
    }),
  )
  // One order, whichever server answered first, so equal answers compare equal.
  return Object.fromEntries(Object.entries(providers).sort(([a], [b]) => (a < b ? -1 : 1)))
}

/**
 * The same context with the local providers in OpenCode's inline config. A provider the
 * environment's own inline config names is left as it is there. `secretsDir` gets one owner-only
 * file per key.
 */
export function withLocalProviders(
  context: HarnessContext,
  providers: LocalProviders,
  secretsDir: string,
): HarnessContext {
  if (!takesLocalModels(context.installation.kind) || Object.keys(providers).length === 0) {
    return context
  }
  const raw = context.env[OPENCODE_CONFIG_ENV]
  const config = raw === undefined ? {} : parsedObject(raw)
  // Malformed: the launch refuses it by name (`posture.ts`).
  if (!config) return context
  const own = isRecord(config.provider) ? config.provider : {}
  const provider = { ...withKeysInFiles(providers, secretsDir), ...own }
  return Object.freeze({
    ...context,
    env: Object.freeze({
      ...context.env,
      [OPENCODE_CONFIG_ENV]: JSON.stringify({ ...config, provider }),
    }),
  })
}

// ---- the servers ----

function localServers(scope: LocalModelScope): LocalServer[] {
  const omlx = omlxServer(scope.home)
  return [
    ollamaServer(scope.env),
    { id: 'lmstudio', name: 'LM Studio', origin: 'http://127.0.0.1:1234', models: lmStudioModels },
    ...(omlx ? [omlx] : []),
  ]
}

function ollamaServer(env: HarnessEnvironment): LocalServer {
  return {
    id: 'ollama',
    name: 'Ollama',
    origin: ollamaOrigin(env.OLLAMA_HOST),
    models: ollamaModels,
  }
}

/** `OLLAMA_HOST` as Ollama reads it: a host, a port or both, with or without a scheme. */
export function ollamaOrigin(value: string | undefined): string {
  const fallback = 'http://127.0.0.1:11434'
  const text = value?.trim().replace(/^["']|["']$/g, '')
  if (!text) return fallback
  const scheme = /^(https?):\/\//.exec(text)?.[1]
  const rest = text.replace(/^https?:\/\//, '')
  try {
    const url = new URL(`${scheme ?? 'http'}://${rest.startsWith(':') ? `127.0.0.1${rest}` : rest}`)
    const port = /^(?:\[[^\]]*\]|[^:/]*):(\d+)/.exec(rest)?.[1]
    const defaultPort = scheme === 'https' ? '443' : scheme === 'http' ? '80' : '11434'
    return `${url.protocol}//${reachableHost(url.hostname)}:${port ?? defaultPort}`
  } catch {
    return fallback
  }
}

async function ollamaModels(get: GetJson): Promise<LocalModel[]> {
  const listed = records(asRecord(await get('/api/tags')).models)
  const models = await Promise.all(
    listed.map(async (entry): Promise<LocalModel | undefined> => {
      const id = text(entry.model) ?? text(entry.name)
      if (!id) return undefined
      const shown = asRecord(await get('/api/show', { model: id }).catch(() => undefined))
      const can = Array.isArray(shown.capabilities) ? shown.capabilities : undefined
      if (can && !can.includes('completion')) return undefined
      const largest = Object.entries(asRecord(shown.model_info)).find(([key]) =>
        key.endsWith('.context_length'),
      )?.[1]
      return {
        id,
        // What the server is set to accept, when it says; else what the model could.
        context: positive(shown.serving_context_length) ?? positive(largest),
        ...(can ? { tools: can.includes('tools'), vision: can.includes('vision') } : {}),
      }
    }),
  )
  return models.filter((model) => model !== undefined)
}

async function lmStudioModels(get: GetJson): Promise<LocalModel[]> {
  return records(asRecord(await get('/api/v1/models')).models).flatMap((entry) => {
    const id = text(entry.key)
    if (!id || entry.type !== 'llm') return []
    const loaded = records(entry.loaded_instances).flatMap(
      (instance) => positive(asRecord(instance.config).context_length) ?? [],
    )
    const can = asRecord(entry.capabilities)
    return [
      {
        id,
        name: text(entry.display_name),
        context: loaded.length > 0 ? Math.min(...loaded) : positive(entry.max_context_length),
        tools: flag(can.trained_for_tool_use),
        vision: flag(can.vision),
      },
    ]
  })
}

/** oMLX as its settings file describes it; without the file it was never set up here. */
function omlxServer(home: string): LocalServer | undefined {
  const settings = readObject(join(home, '.omlx', 'settings.json'))
  if (!settings) return undefined
  const server = asRecord(settings.server)
  const host = text(server.host)?.split(',')[0]?.trim() || '127.0.0.1'
  const apiKey = text(asRecord(settings.auth).api_key)
  return {
    id: 'omlx',
    name: 'oMLX',
    origin: `http://${reachableHost(host)}:${positive(server.port) ?? 8000}`,
    ...(apiKey ? { apiKey } : {}),
    models: omlxModels,
  }
}

async function omlxModels(get: GetJson): Promise<LocalModel[]> {
  return records(asRecord(await get('/v1/models/status')).models).flatMap((entry) => {
    const id = text(entry.model_alias) ?? text(entry.id)
    const type = text(entry.model_type)
    if (!id || entry.is_hidden === true || (type && type !== 'llm' && type !== 'vlm')) return []
    return [
      {
        id,
        context: positive(entry.max_context_window),
        output: positive(entry.max_tokens),
        vision: type === 'vlm',
      },
    ]
  })
}

function getJson(server: LocalServer, request: typeof fetch): GetJson {
  return async (path, body) => {
    const response = await request(`${server.origin}${path}`, {
      headers: {
        ...(server.apiKey ? { authorization: `Bearer ${server.apiKey}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      // A key goes to the server it belongs to, and nowhere that server points.
      redirect: 'error',
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    })
    if (!response.ok) throw new Error(`${server.name} answered ${response.status}`)
    return response.json()
  }
}

function providerFor(
  server: LocalServer,
  listed: LocalModel[],
): Record<string, unknown> | undefined {
  const models = listed.filter(({ context }) => !context || context >= SMALLEST_CONTEXT)
  if (models.length === 0) return undefined
  return {
    npm: OPENAI_COMPATIBLE,
    name: server.name,
    options: {
      baseURL: `${server.origin}/v1`,
      ...(server.apiKey ? { apiKey: server.apiKey } : {}),
    },
    models: Object.fromEntries(
      [...models]
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map((model) => [
          model.id,
          {
            name: model.name ?? model.id,
            // OpenCode reads a missing one as "no tools" on some versions.
            tool_call: model.tools ?? true,
            modalities: { input: model.vision ? ['text', 'image'] : ['text'], output: ['text'] },
            ...(model.vision ? { attachment: true } : {}),
            ...(model.context
              ? {
                  limit: {
                    context: model.context,
                    output: Math.min(model.output ?? DEFAULT_OUTPUT_TOKENS, model.context),
                  },
                }
              : {}),
          },
        ]),
    ),
  }
}

/** What the server says, under what the person's file says of the same server. The address and
 *  key stay the ones that just answered. */
function withOwn(
  found: Record<string, unknown>,
  own: Record<string, unknown>,
): Record<string, unknown> {
  const foundModels = asRecord(found.models)
  const ownModels = asRecord(own.models)
  return {
    ...found,
    ...own,
    options: { ...asRecord(own.options), ...asRecord(found.options) },
    models: {
      ...foundModels,
      ...Object.fromEntries(
        Object.entries(ownModels).map(([id, model]) => [
          id,
          { ...asRecord(foundModels[id]), ...asRecord(model) },
        ]),
      ),
    },
  }
}

// ---- the person's own config ----

/** Every provider of the person's config files, in the shape 1.x and 2.x both read. */
function configuredProviders(scope: LocalModelScope): Record<string, Record<string, unknown>> {
  const dir = join(selectedRoot(scope.env, 'XDG_CONFIG_HOME', scope.home, '.config'), 'opencode')
  const providers: Record<string, Record<string, unknown>> = {}
  for (const file of ['opencode.json', 'opencode.jsonc']) {
    const config = readObject(join(dir, file))
    if (!config) continue
    for (const [id, value] of Object.entries(asRecord(config.provider))) {
      if (isRecord(value)) providers[id] = absoluteFiles(value, dir)
    }
    for (const [id, value] of Object.entries(asRecord(config.providers))) {
      if (isRecord(value)) providers[id] = absoluteFiles(fromVersion2(value), dir)
    }
  }
  return providers
}

/** A provider written for OpenCode 2 (`providers`), as the `provider` entry both versions read. */
function fromVersion2(provider: Record<string, unknown>): Record<string, unknown> {
  const headers = asRecord(provider.headers)
  return {
    npm: text(provider.package)?.replace(/^aisdk:/, '') ?? OPENAI_COMPATIBLE,
    ...(text(provider.name) ? { name: provider.name } : {}),
    options: {
      ...asRecord(provider.settings),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    },
    models: Object.fromEntries(
      Object.entries(asRecord(provider.models)).map(([id, value]) => {
        const model = asRecord(value)
        const can = asRecord(model.capabilities)
        return [
          id,
          {
            ...(text(model.modelID) ? { id: model.modelID } : {}),
            ...(text(model.name) ? { name: model.name } : {}),
            ...(isRecord(model.limit) ? { limit: model.limit } : {}),
            ...(flag(can.tools) === undefined ? {} : { tool_call: can.tools }),
            ...(Array.isArray(can.input) && Array.isArray(can.output)
              ? { modalities: { input: can.input, output: can.output } }
              : {}),
          },
        ]
      }),
    ),
  }
}

/** OpenCode reads `{file:./key}` from the folder of the config that says it; inline config has none. */
function absoluteFiles<T>(value: T, dir: string): T {
  if (typeof value === 'string') {
    return value.replace(/\{file:([^}]+)\}/g, (whole, path: string) =>
      path.startsWith('~') ? whole : `{file:${resolve(dir, path)}}`,
    ) as T
  }
  if (Array.isArray(value)) return value.map((item) => absoluteFiles(item, dir)) as T
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, absoluteFiles(item, dir)]),
    ) as T
  }
  return value
}

// ---- keys ----

function withKeysInFiles(
  providers: LocalProviders,
  secretsDir: string,
): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(providers).map(([id, provider]) => {
      const options = asRecord(provider.options)
      const headers = asRecord(options.headers)
      const inFile = (name: string, value: unknown): unknown =>
        typeof value === 'string' && value !== '' && !/^\{(?:env|file):[^}]+\}$/.test(value)
          ? `{file:${writeSecret(secretsDir, `${id}-${name}`, value)}}`
          : value
      return [
        id,
        {
          ...provider,
          options: {
            ...options,
            ...(options.apiKey === undefined ? {} : { apiKey: inFile('key', options.apiKey) }),
            ...(Object.keys(headers).length === 0
              ? {}
              : {
                  headers: Object.fromEntries(
                    Object.entries(headers).map(([name, value]) => [
                      name,
                      inFile(`header-${name}`, value),
                    ]),
                  ),
                }),
          },
        },
      ]
    }),
  )
}

function writeSecret(dir: string, name: string, value: string): string {
  const path = join(dir, encodeURIComponent(name))
  try {
    if (readFileSync(path, 'utf8') === value) return path
  } catch {
    /* Not written yet. */
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const temporary = `${path}.${process.pid}`
  writeFileSync(temporary, value, { mode: 0o600 })
  renameSync(temporary, path)
  return path
}

// ---- addresses ----

function baseUrlOf(provider: Readonly<Record<string, unknown>>): string | undefined {
  return text(asRecord(provider.options).baseURL) ?? text(provider.api)
}

function originOf(url: string): string | undefined {
  try {
    const { protocol, hostname, port } = new URL(url)
    const usual = protocol === 'https:' ? '443' : '80'
    return `${protocol}//${reachableHost(hostname)}:${port || usual}`
  } catch {
    return undefined
  }
}

/** Where a server that listens on `host` is reached from this machine. */
function reachableHost(host: string): string {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (['', '0.0.0.0', '::', 'localhost'].includes(bare)) return '127.0.0.1'
  return bare.includes(':') ? `[${bare}]` : bare
}

/** This machine, or a private network: loopback, RFC 1918, link-local, the shared range Tailscale
 *  uses, and `.local` names. A key for any other address stays the person's own. */
export function isLocalUrl(url: string | undefined): boolean {
  let host: string
  try {
    host = new URL(url ?? '').hostname.replace(/^\[|\]$/g, '').toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host.includes(':')) return host === '::1' || /^(?:f[cd]|fe[89ab])/.test(host)
  const octets = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)
  if (!octets) return false
  const [first, second] = [Number(octets[1]), Number(octets[2])]
  return (
    first === 127 ||
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254) ||
    (first === 100 && second >= 64 && second <= 127)
  )
}

// ---- reading what others wrote ----

function readObject(path: string): Record<string, unknown> | undefined {
  try {
    const value = parseJsonc(readFileSync(path, 'utf8'))
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

function parsedObject(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw)
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})
const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined
const flag = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined
const positive = (value: unknown): number | undefined =>
  typeof value === 'number' && value > 0 ? value : undefined
