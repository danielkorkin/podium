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
 *
 * A shared command server starts when the agent first uses it: the agent is given
 * `podium-host mcp` in its place, which answers what tools it has from an earlier session
 * (`packages/pty/vendor/podium-host/src/mcp.rs`). It is a command like any other to every
 * adapter. Windows has no such mode, so there the server starts with the session.
 *
 * The command servers of the agent's own config get the same stand-in, under their own names
 * (`packages/harness/src/own-servers.ts`). They are marked `shared` too: they are the person's.
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { OwnCommandServer } from '@podium/harness'
import type { SessionSpec } from '@podium/harness/driver/host'
import { resolveHostBin } from '@podium/process/durable'
import type { SharedMcpServer, ToolMount } from '@podium/protocol'
import { stateDir } from '@podium/runtime/config'

/** What starts a command server on first use: the program, and where it saves tool lists. */
export interface FirstUseStart {
  hostBin: string
  catalogDir: string
}

export function firstUseStart(): FirstUseStart | undefined {
  const hostBin = process.platform === 'win32' ? undefined : resolveHostBin()
  return hostBin ? { hostBin, catalogDir: join(stateDir(), 'mcp-tools') } : undefined
}

/** The stand-in's command line. `identity` is all that may change the server's tools: the digest
 *  names an owner-only file, it is not the values. */
function standIn(
  start: FirstUseStart,
  { command, args }: { command: string; args: readonly string[] },
  identity: string,
): { command: string; args: string[] } {
  const key = createHash('sha256').update(identity).digest('hex').slice(0, 32)
  return {
    command: start.hostBin,
    args: ['mcp', '--catalog', start.catalogDir, '--key', key, '--', command, ...args],
  }
}

/** The server as the agent is given it. */
function sharedServer(
  { name, ...server }: SharedMcpServer,
  firstUse: () => FirstUseStart | undefined,
): Record<string, unknown> {
  if (server.type === 'http') return { ...server, shared: true }
  const { startWithSession, ...direct } = server
  const start = startWithSession ? undefined : firstUse()
  if (!start) return { ...direct, shared: true }
  const { command, args, env } = direct
  const identity = JSON.stringify([name, command, args, Object.entries(env).sort()])
  return { ...direct, ...standIn(start, direct, identity), shared: true }
}

/** The MCP configuration JSON of these servers, or `undefined` for none. Podium's own mount wins
 *  over a shared server of the same name, and that one over the agent's own. */
export function toolMountsMcpConfig(
  mounts: readonly ToolMount[] | undefined,
  shared?: readonly SharedMcpServer[] | undefined,
  firstUse: () => FirstUseStart | undefined = firstUseStart,
  own?: readonly OwnCommandServer[] | undefined,
): string | undefined {
  const servers: Record<string, Record<string, unknown>> = {}
  // Without a stand-in there is nothing to add: the agent starts its own.
  const start = own?.length ? firstUse() : undefined
  for (const { name, command, args, env, fields, identity } of (start && own) ?? [])
    servers[name] = {
      ...(env ? { env } : {}),
      ...(fields ? { fields } : {}),
      ...standIn(start as FirstUseStart, { command, args }, JSON.stringify([name, identity])),
      shared: true,
    }
  for (const server of shared ?? []) servers[server.name] = sharedServer(server, firstUse)
  for (const mount of mounts ?? []) {
    servers[mount.name] = { type: 'http', url: mount.url, headers: { ...mount.headers } }
  }
  return Object.keys(servers).length > 0 ? JSON.stringify({ mcpServers: servers }) : undefined
}

/** The spec's MCP declaration for a start that carries these servers. */
export function toolMountsSpec(
  mounts: readonly ToolMount[] | undefined,
  shared?: readonly SharedMcpServer[] | undefined,
  own?: readonly OwnCommandServer[] | undefined,
): SessionSpec['mcpServers'] {
  const config = toolMountsMcpConfig(mounts, shared, firstUseStart, own)
  return config
    ? { supported: true, value: { transport: 'inline', config } }
    : { supported: false, reason: 'the server mounted no tools for this session' }
}
