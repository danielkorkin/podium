/**
 * A SESSION'S TOOL MOUNTS AS THE SPEC'S MCP DECLARATION (POD-7776).
 *
 * The server resolves a session's tool mounts, and the workspace's shared MCP servers it gets,
 * for each process start and sends them with the start material (or a first start's `spawn`
 * frame). The daemon holds them only for that start: they become the spec's `mcpServers` here,
 * in the one MCP configuration shape every harness adapter and server driver already reads
 * (`{ mcpServers: { <name>: … } }`), and each adapter renders it its own way (ADR 10). Nothing
 * here is stored: a header or a variable can hold a secret.
 *
 * A shared server is marked `shared`: Podium's grants never approve its tools, and no journal
 * keeps it (`packages/harness/src/mcp-servers.ts`).
 */
import type { SessionSpec } from '@podium/harness/driver/host'
import type { SharedMcpServer, ToolMount } from '@podium/protocol'

/** The MCP configuration JSON of these servers, or `undefined` for none. Podium's own mount wins
 *  over a shared server of the same name. */
export function toolMountsMcpConfig(
  mounts: readonly ToolMount[] | undefined,
  shared?: readonly SharedMcpServer[] | undefined,
): string | undefined {
  const servers: Record<string, Record<string, unknown>> = {}
  for (const { name, ...server } of shared ?? []) servers[name] = { ...server, shared: true }
  for (const mount of mounts ?? []) {
    servers[mount.name] = { type: 'http', url: mount.url, headers: { ...mount.headers } }
  }
  return Object.keys(servers).length > 0 ? JSON.stringify({ mcpServers: servers }) : undefined
}

/** The spec's MCP declaration for a start that carries these servers. */
export function toolMountsSpec(
  mounts: readonly ToolMount[] | undefined,
  shared?: readonly SharedMcpServer[] | undefined,
): SessionSpec['mcpServers'] {
  const config = toolMountsMcpConfig(mounts, shared)
  return config
    ? { supported: true, value: { transport: 'inline', config } }
    : { supported: false, reason: 'the server mounted no tools for this session' }
}
