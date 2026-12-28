import { join } from 'node:path'
import type { LaunchFile } from './manifest.js'
import { commonMcpConfig, mcpServerEntries } from './mcp-servers.js'

/** The file each Claude launch reads its servers from, one per kind of process, so a session's
 *  terminal, engine and one-shot turns never write over each other's. */
export const CLAUDE_MCP_CONFIG_FILE = {
  terminal: 'claude-tool-mounts.json',
  engine: 'claude-engine-tool-mounts.json',
  turn: 'claude-turn-tool-mounts.json',
} as const

export type ClaudeMcpLaunch = keyof typeof CLAUDE_MCP_CONFIG_FILE

/**
 * The servers Claude actually mounts, as an `--mcp-config` file's contents: HTTP servers with
 * their real header values and command servers with their variables. A server with neither an
 * address nor a command is dropped; a configuration that parses to nothing mounts nothing.
 * Throws `refusal` on malformed JSON, so a launch that asked for tools never starts without them.
 */
export function claudeMcpConfigContents(mcpConfig: string, refusal: string): string {
  return commonMcpConfig(mcpServerEntries(mcpConfig, refusal))
}

/** The `--mcp-config` file of one Claude launch in `runtimeDir`, and the launch file that
 *  writes it. */
export function claudeMcpConfigFile(
  runtimeDir: string,
  launch: ClaudeMcpLaunch,
  contents: string,
): { path: string; file: LaunchFile } {
  const path = join(runtimeDir, CLAUDE_MCP_CONFIG_FILE[launch])
  return { path, file: { path, contents } }
}
