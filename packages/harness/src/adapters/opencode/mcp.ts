import { join } from 'node:path'
import type { LaunchFile } from '../../manifest.js'
import { mcpServerEntries } from '../../mcp-servers.js'

/** The inline config variable OpenCode reads. The agent's commands inherit it, so no value that
 *  can be a secret is written into it. */
export const OPENCODE_CONFIG_ENV = 'OPENCODE_CONFIG_CONTENT'

/** Which process reads the files, so two processes of one session never share a folder. */
export type OpencodeMcpLaunch = 'terminal' | 'engine' | 'turn'

/**
 * A launch's MCP servers as OpenCode's `mcp` block. Every header and variable value sits in an
 * owner-only file in the session's runtime folder, named with OpenCode's own `{file:…}`
 * substitution (measured, 1.18.35).
 */
export function opencodeMcpServers(
  mcpConfig: string | undefined,
  runtimeDir: string | undefined,
  launch: OpencodeMcpLaunch,
): { mcp: Record<string, unknown>; files: LaunchFile[] } {
  const entries = mcpServerEntries(
    mcpConfig,
    'malformed MCP config for opencode — refusing a run without its tools',
  )
  const mcp: Record<string, unknown> = {}
  const files: LaunchFile[] = []
  for (const [at, entry] of entries.entries()) {
    const values = (record: Record<string, string>): Record<string, string> =>
      Object.fromEntries(
        Object.entries(record).map(([name, value], index) => {
          if (!runtimeDir) {
            throw new Error('opencode MCP servers need the session runtime folder for their values')
          }
          const path = join(runtimeDir, `opencode-mcp-${launch}`, `${at}-${index}`)
          files.push({ path, contents: value })
          return [name, `{file:${path}}`]
        }),
      )
    mcp[entry.name] =
      entry.type === 'http'
        ? { type: 'remote', url: entry.url, enabled: true, headers: values(entry.headers) }
        : {
            type: 'local',
            command: [entry.command, ...entry.args],
            enabled: true,
            environment: values(entry.env),
          }
  }
  return { mcp, files }
}

/** The same servers as a launch's own env and files; empty when it has none. The posture section
 *  merges the person's inline config into the env. */
export function opencodeMcpLaunch(
  mcpConfig: string | undefined,
  runtimeDir: string | undefined,
  launch: OpencodeMcpLaunch,
): { env?: Record<string, string>; files?: LaunchFile[] } {
  const { mcp, files } = opencodeMcpServers(mcpConfig, runtimeDir, launch)
  if (Object.keys(mcp).length === 0) return {}
  return { env: { [OPENCODE_CONFIG_ENV]: JSON.stringify({ mcp }) }, files }
}
