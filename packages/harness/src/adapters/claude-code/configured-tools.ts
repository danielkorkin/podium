import { join } from 'node:path'
import {
  type ConfiguredTool,
  type ConfiguredToolsInput,
  isObject,
  jsonFile,
  mcpObjectTools,
  projectFolders,
  uniqueTools,
} from '../../configured-tools.js'
import { claudeStateFile } from './state-file.js'

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []

/**
 * Claude Code's own MCP servers and plugins. Servers: `.claude.json` (the account's, and the
 * ones a person added for one folder) and the repository's `.mcp.json`. Plugins: what is
 * installed, on where `enabledPlugins` says so, the nearest settings file winning. Connectors
 * added on claude.ai are in none of these files, so they are not listed.
 */
export async function claudeConfiguredTools(
  input: ConfiguredToolsInput,
): Promise<ConfiguredTool[]> {
  const { roots, env, home } = input.context
  const state = (await jsonFile(claudeStateFile(home, env))) ?? {}
  const folders = projectFolders(input)
  const tools: ConfiguredTool[] = []
  const projects = isObject(state.projects) ? state.projects : {}
  const entries = folders.map((folder) => projects[folder]).filter(isObject)
  const off = new Set(
    entries.flatMap((e) => [...names(e.disabledMcpServers), ...names(e.disabledMcpjsonServers)]),
  )
  const isOff = (name: string) => off.has(name)
  for (const entry of entries) tools.push(...mcpObjectTools(entry.mcpServers, 'project', isOff))
  for (const folder of folders) {
    const file = await jsonFile(join(folder, '.mcp.json'))
    tools.push(...mcpObjectTools(file?.mcpServers, 'project', isOff))
  }
  tools.push(...mcpObjectTools(state.mcpServers, 'global', isOff))

  const config = roots.config ?? roots.state
  const settings: { scope: ConfiguredTool['scope']; plugins: Record<string, unknown> }[] = []
  const read = async (path: string, scope: ConfiguredTool['scope']) => {
    const file = await jsonFile(path)
    if (isObject(file?.enabledPlugins)) settings.push({ scope, plugins: file.enabledPlugins })
  }
  for (const folder of folders) {
    await read(join(folder, '.claude', 'settings.local.json'), 'project')
    await read(join(folder, '.claude', 'settings.json'), 'project')
  }
  await read(join(config, 'settings.json'), 'global')
  const installed = await jsonFile(join(config, 'plugins', 'installed_plugins.json'))
  const installedNames = isObject(installed?.plugins) ? Object.keys(installed.plugins) : []
  for (const name of new Set([
    ...settings.flatMap((s) => Object.keys(s.plugins)),
    ...installedNames,
  ])) {
    const decided = settings.find((s) => name in s.plugins)
    const inAccount = settings.some((s) => s.scope === 'global' && name in s.plugins)
    tools.push({
      kind: 'plugin',
      name,
      scope: inAccount || !decided ? 'global' : decided.scope,
      enabled: decided?.plugins[name] === true,
    })
  }
  return uniqueTools(tools)
}
