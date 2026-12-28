import { join } from 'node:path'
import type { LaunchFile } from '../../manifest.js'
import { commonMcpServer, type McpServerEntry, mcpServerEntries } from '../../mcp-servers.js'

/** Pi reads `$NAME` in a value as a variable and a leading `!` as a command to run; a shared
 *  server's values are plain text, so both are escaped the way Pi documents. */
function literal(value: string): string {
  const escaped = value.replaceAll('$', '$$$$')
  return escaped.startsWith('!') ? `$${escaped}` : escaped
}

const literals = (record: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(record).map(([name, value]) => [name, literal(value)]))

function piServer(entry: McpServerEntry): Record<string, unknown> {
  const { type: _type, ...config } = commonMcpServer(
    entry.type === 'http'
      ? { ...entry, headers: literals(entry.headers) }
      : { ...entry, env: literals(entry.env) },
  )
  return config
}

/**
 * One session's MCP servers, as a Pi extension that registers them (`pi.registerMcpServer`,
 * Pi 1.6 and later; an older Pi loads the extension and gets none). Pi keeps a server of the
 * person's own `mcp.json` over one registered under the same name.
 */
export function piSharedServersExtension(
  mcpConfig: string | undefined,
  runtimeDir: string | undefined,
): { args: string[]; files: LaunchFile[] } {
  const entries = mcpServerEntries(
    mcpConfig,
    'malformed MCP config for pi — refusing a run without its tools',
  )
  if (entries.length === 0) return { args: [], files: [] }
  if (!runtimeDir) throw new Error('pi MCP servers need the session runtime folder')
  const path = join(runtimeDir, 'pi-shared-tools.mjs')
  const servers = entries.map((entry) => [entry.name, piServer(entry)])
  return {
    args: ['-e', path],
    files: [
      {
        path,
        contents: `const servers = ${JSON.stringify(servers)}
export default function (pi) {
  if (typeof pi.registerMcpServer !== 'function') return
  for (const [name, config] of servers) pi.registerMcpServer(name, config)
}
`,
      },
    ],
  }
}

/**
 * The person's own servers a session starts without. Pi has no switch for one server of one
 * session, so this refuses their tools (`mcp__<server>__<tool>`): the server still starts.
 */
export function piBlockedServersExtension(
  names: readonly string[],
  runtimeDir: string,
): { args: string[]; files: LaunchFile[] } {
  if (names.length === 0) return { args: [], files: [] }
  const path = join(runtimeDir, 'pi-switched-off-tools.mjs')
  return {
    args: ['-e', path],
    files: [
      {
        path,
        contents: `const off = ${JSON.stringify(names)}
export default function (pi) {
  pi.on('tool_call', (event) => {
    const server = off.find((name) => event.toolName.startsWith('mcp__' + name + '__'))
    if (server) return { block: true, reason: 'The MCP server ' + server + ' is switched off for this project.' }
  })
}
`,
      },
    ],
  }
}
