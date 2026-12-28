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

/** Pi's own MCP servers (`mcp.json`) and packages (`packages` in `settings.json`), from its
 *  agent folder and the project's `.pi`. */
export async function piConfiguredTools(input: ConfiguredToolsInput): Promise<ConfiguredTool[]> {
  const tools: ConfiguredTool[] = []
  const read = async (dir: string, scope: ConfiguredTool['scope']) => {
    tools.push(...mcpObjectTools((await jsonFile(join(dir, 'mcp.json')))?.mcpServers, scope))
    tools.push(...packageTools((await jsonFile(join(dir, 'settings.json')))?.packages, scope))
  }
  for (const folder of projectFolders(input)) await read(join(folder, '.pi'), 'project')
  await read(input.context.roots.state, 'global')
  return uniqueTools(tools)
}
