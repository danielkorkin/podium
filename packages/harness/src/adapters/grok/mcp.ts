import { join } from 'node:path'
import type { LaunchFile } from '../../manifest.js'
import { commonMcpConfig, type McpServerEntry, mcpServerEntries } from '../../mcp-servers.js'

const REFUSAL = 'malformed MCP config for grok — refusing a run without its tools'

/**
 * A terminal's or a turn's MCP servers, as a plugin of this one session (`--plugin-dir`): Grok
 * takes no MCP configuration per launch otherwise. The file is owner-only, in the session's
 * runtime folder. `grok plugin validate` accepts the folder (1.0.116); the servers starting
 * from it was not run, for want of a signed-in account.
 */
export function grokMcpPlugin(
  mcpConfig: string | undefined,
  runtimeDir: string | undefined,
): { args: string[]; files: LaunchFile[] } {
  const entries = mcpServerEntries(mcpConfig, REFUSAL)
  if (entries.length === 0) return { args: [], files: [] }
  if (!runtimeDir) throw new Error('grok MCP servers need the session runtime folder')
  const root = join(runtimeDir, 'grok-tools')
  return {
    args: ['--plugin-dir', root],
    files: [
      {
        path: join(root, 'plugin.json'),
        contents: JSON.stringify({ name: 'podium-shared-tools', version: '1.0.0' }),
      },
      { path: join(root, '.mcp.json'), contents: commonMcpConfig(entries) },
    ],
  }
}

const pairs = (record: Record<string, string>) =>
  Object.entries(record).map(([name, value]) => ({ name, value }))

/** One server as an ACP `mcpServers` entry of `session/new` and `session/load`. */
function acpServer(entry: McpServerEntry): Record<string, unknown> {
  return entry.type === 'http'
    ? { type: 'http', name: entry.name, url: entry.url, headers: pairs(entry.headers) }
    : { name: entry.name, command: entry.command, args: [...entry.args], env: pairs(entry.env) }
}

/** An engine session's MCP servers, sent over the engine's own pipe. */
export function grokAcpMcpServers(mcpConfig: string | undefined): Record<string, unknown>[] {
  return mcpServerEntries(mcpConfig, REFUSAL).map(acpServer)
}
