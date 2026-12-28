import { join } from 'node:path'
import {
  type ConfiguredTool,
  type ConfiguredToolsInput,
  folderNames,
  jsonFile,
  mcpObjectTools,
  mcpTomlTools,
  projectFolders,
  tomlFile,
  uniqueTools,
} from '../../configured-tools.js'

/** Grok's own MCP servers (`config.toml` in its home, `.grok/config.toml` and `.mcp.json` in the
 *  project) and the plugins in its home. */
export async function grokConfiguredTools(input: ConfiguredToolsInput): Promise<ConfiguredTool[]> {
  const tools: ConfiguredTool[] = []
  for (const folder of projectFolders(input)) {
    tools.push(...mcpTomlTools(await tomlFile(join(folder, '.grok', 'config.toml')), 'project'))
    const file = await jsonFile(join(folder, '.mcp.json'))
    tools.push(...mcpObjectTools(file?.mcpServers, 'project'))
  }
  const { state } = input.context.roots
  tools.push(...mcpTomlTools(await tomlFile(join(state, 'config.toml')), 'global'))
  for (const name of await folderNames(join(state, 'plugins')))
    tools.push({ kind: 'plugin', name, scope: 'global', enabled: true })
  return uniqueTools(tools)
}
