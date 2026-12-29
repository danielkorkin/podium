/**
 * THE MCP CONFIGURATION A LAUNCH CARRIES, READ ONCE FOR EVERY ADAPTER.
 *
 * The daemon hands a launch one JSON text, `{ mcpServers: { <name>: … } }`. Two kinds of server
 * are in it: Podium's own tool mounts (POD-7776), whose tools run unasked, and the workspace's
 * SHARED servers (`agentTools` in the settings), marked `shared: true`. A shared server is the
 * person's choice, not Podium's: no posture approves its tools, and its secret values are never
 * journalled. The marker is Podium's own and reaches no harness: adapters render the entries
 * below, never the raw text.
 */

import { isObject } from './configured-tools.js'

export type McpServerEntry = { readonly name: string; readonly shared: boolean } & (
  | { readonly type: 'http'; readonly url: string; readonly headers: Record<string, string> }
  | {
      readonly type: 'stdio'
      readonly command: string
      readonly args: readonly string[]
      readonly env: Record<string, string>
      /** Other fields of the definition, for the agent whose own config it repeats. */
      readonly fields?: Record<string, unknown>
    }
)

type RawServer = {
  shared?: unknown
  url?: unknown
  headers?: unknown
  command?: unknown
  args?: unknown
  env?: unknown
  fields?: unknown
}

const strings = (value: unknown): Record<string, string> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'),
      )
    : {}

/**
 * The servers a configuration declares. One with neither an address nor a command is dropped.
 * Throws `refusal` on malformed JSON: a launch that asked for tools never starts without them.
 */
export function mcpServerEntries(mcpConfig: string | undefined, refusal: string): McpServerEntry[] {
  if (!mcpConfig) return []
  let servers: Record<string, RawServer>
  try {
    servers = (JSON.parse(mcpConfig) as { mcpServers?: typeof servers }).mcpServers ?? {}
  } catch {
    throw new Error(refusal)
  }
  const out: McpServerEntry[] = []
  for (const [name, server] of Object.entries(servers)) {
    const shared = server.shared === true
    if (typeof server.url === 'string' && server.url) {
      out.push({ name, shared, type: 'http', url: server.url, headers: strings(server.headers) })
    } else if (typeof server.command === 'string' && server.command) {
      const args = Array.isArray(server.args) ? server.args.map(String) : []
      const env = strings(server.env)
      const { fields } = server
      out.push({
        name,
        shared,
        type: 'stdio',
        command: server.command,
        args,
        env,
        ...(isObject(fields) ? { fields } : {}),
      })
    }
  }
  return out
}

/** One entry in the `mcpServers` shape Claude, Cursor, Antigravity, Grok and Pi share. */
export function commonMcpServer(entry: McpServerEntry): Record<string, unknown> {
  if (entry.type === 'http') {
    return {
      type: 'http',
      url: entry.url,
      ...(Object.keys(entry.headers).length > 0 ? { headers: { ...entry.headers } } : {}),
    }
  }
  return {
    ...entry.fields,
    command: entry.command,
    args: [...entry.args],
    ...(Object.keys(entry.env).length > 0 ? { env: { ...entry.env } } : {}),
  }
}

/** A `{ mcpServers }` file's contents in that shape. */
export function commonMcpConfig(entries: readonly McpServerEntry[]): string {
  return JSON.stringify({
    mcpServers: Object.fromEntries(entries.map((entry) => [entry.name, commonMcpServer(entry)])),
  })
}

/**
 * The configuration without the workspace's shared servers: what an engine's journal may keep.
 * Their secrets are sealed on the server and are on a machine only while a start needs them.
 * Undefined when nothing is left, or when the text cannot be read.
 */
export function withoutSharedServers(mcpConfig: string | undefined): string | undefined {
  if (!mcpConfig) return undefined
  try {
    const servers = (JSON.parse(mcpConfig) as { mcpServers?: Record<string, RawServer> }).mcpServers
    const own = Object.entries(servers ?? {}).filter(([, server]) => server.shared !== true)
    if (own.length === Object.keys(servers ?? {}).length) return mcpConfig
    return own.length > 0 ? JSON.stringify({ mcpServers: Object.fromEntries(own) }) : undefined
  } catch {
    return undefined
  }
}
