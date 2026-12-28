import { join } from 'node:path'
import {
  type ConfiguredTool,
  type ConfiguredToolsInput,
  jsonFile,
  mcpObjectTools,
  packageTools,
  projectFolders,
  uniqueTools,
} from '../../configured-tools.js'

const FILES = ['opencode.jsonc', 'opencode.json', 'config.json']

/** OpenCode's own MCP servers (`mcp`) and plugins (`plugin`), from its global config and the
 *  project's. */
export async function opencodeConfiguredTools(
  input: ConfiguredToolsInput,
): Promise<ConfiguredTool[]> {
  const tools: ConfiguredTool[] = []
  const read = async (dir: string, scope: ConfiguredTool['scope']) => {
    for (const name of FILES) {
      if (scope === 'project' && name === 'config.json') continue
      const file = await jsonFile(join(dir, name))
      tools.push(...mcpObjectTools(file?.mcp, scope), ...packageTools(file?.plugin, scope))
    }
  }
  for (const folder of projectFolders(input)) {
    await read(join(folder, '.opencode'), 'project')
    await read(folder, 'project')
  }
  const { config, state } = input.context.roots
  await read(config ?? state, 'global')
  return uniqueTools(tools)
}
