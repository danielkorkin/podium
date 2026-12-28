import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  type ConfiguredTool,
  type ConfiguredToolsInput,
  mcpTomlTools,
  tomlFile,
  uniqueTools,
} from '../../configured-tools.js'
import type { TomlTable } from '../../toml-tables.js'

const pluginTools = (
  tables: readonly TomlTable[],
  scope: ConfiguredTool['scope'],
): ConfiguredTool[] =>
  tables.flatMap(({ path, values }) => {
    const name = path[1]
    if (path.length !== 2 || path[0] !== 'plugins' || name === undefined) return []
    return [{ kind: 'plugin' as const, name, scope, enabled: values.enabled !== false }]
  })

/**
 * The folders whose `.codex/config.toml` Codex reads, nearest first: the working folder and each
 * one above it up to the checkout's root (the first with a `.git`). Outside a checkout, only the
 * working folder.
 */
function codexProjectFolders(workdir: string): string[] {
  const folders: string[] = []
  for (let folder = workdir; ; folder = dirname(folder)) {
    folders.push(folder)
    if (existsSync(join(folder, '.git'))) return folders
    if (dirname(folder) === folder) return [workdir]
  }
}

/**
 * Codex's own MCP servers and plugins, from `config.toml` in its home and the project folders'
 * `.codex/config.toml`. Never the main checkout of a linked worktree: Codex does not read it, and
 * it refuses to start on a switch for a server it does not know.
 */
export async function codexConfiguredTools(input: ConfiguredToolsInput): Promise<ConfiguredTool[]> {
  const project = await Promise.all(
    (input.workdir ? codexProjectFolders(input.workdir) : []).map((folder) =>
      tomlFile(join(folder, '.codex', 'config.toml')),
    ),
  )
  const account = await tomlFile(join(input.context.roots.state, 'config.toml'))
  return uniqueTools([
    ...project.flatMap((file) => [
      ...mcpTomlTools(file, 'project'),
      ...pluginTools(file, 'project'),
    ]),
    ...mcpTomlTools(account, 'global'),
    ...pluginTools(account, 'global'),
  ])
}
