import { join } from 'node:path'
import {
  type ConfiguredTool,
  type ConfiguredToolsInput,
  folderNames,
  mcpJsonReader,
  uniqueTools,
} from '../../configured-tools.js'

const configDir = (input: ConfiguredToolsInput): string =>
  input.context.roots.config ?? input.context.roots.state

const servers = mcpJsonReader(
  (input) => join(configDir(input), 'mcp_config.json'),
  ['.agents', 'mcp_config.json'],
)

/** Antigravity's own MCP servers (`mcp_config.json`) and the plugins in its config folder. */
export async function antigravityConfiguredTools(
  input: ConfiguredToolsInput,
): Promise<ConfiguredTool[]> {
  const plugins = await folderNames(join(configDir(input), 'plugins'))
  return uniqueTools([
    ...(await servers(input)),
    ...plugins.map((name) => ({
      kind: 'plugin' as const,
      name,
      scope: 'global' as const,
      enabled: true,
    })),
  ])
}
