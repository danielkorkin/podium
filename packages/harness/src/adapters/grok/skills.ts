import { join } from 'node:path'
import {
  type HarnessCommand,
  type HarnessSkills,
  type SkillFolder,
  unsupported,
} from '../../manifest.js'
import {
  asRecord,
  configuredFolder,
  namesIn,
  pluginSkillFolders,
  readJson,
  readText,
  strings,
  tomlStrings,
  tomlTables,
} from '../../skill-folders.js'

/** The plugins `grok plugin install` put in place: a folder per source, with the plugins in it. */
async function installedPlugins(state: string): Promise<string[]> {
  const { repos } = await readJson(join(state, 'installed-plugins', 'registry.json'))
  const roots: string[] = []
  for (const repo of Object.values(asRecord(repos)).map(asRecord)) {
    const path = strings(repo.path)[0]
    if (!path) continue
    const inside = Object.keys(asRecord(repo.plugins)).flatMap((name) => [
      join(path, name),
      join(path, 'plugins', name),
    ])
    for (const root of [path, ...inside]) if ((await namesIn(root)).length > 0) roots.push(root)
  }
  return roots
}

const GROK_ACP_COMMANDS: readonly HarnessCommand[] = [
  { name: 'compact', description: 'Compress conversation history to save context window' },
  { name: 'context', description: 'Show context window usage and session stats' },
  { name: 'session-info', description: 'Show session details (model, turns, context usage)' },
  {
    name: 'deep-research',
    description:
      'Research with bounded parallel agents, cross-check evidence, and write a cited report',
    argumentHint: '<query>',
  },
  {
    name: 'goal',
    description: 'Set, manage, or check an autonomous goal',
    argumentHint: '<objective> | status | pause | resume | clear',
  },
]

/**
 * Grok's folders as `grok inspect --json` reports them (1.0.116): skills in
 * subfolders too, command files not. It has a plugin off until `[plugins]` in
 * `config.toml` names it, by its name or by an id that ends in it. It reads a
 * project's skills only once the person trusts the project.
 */
export const grokSkills: HarnessSkills = {
  globalDirs: (home, roots) => [
    join(roots.state, 'skills'),
    join(home, '.claude', 'skills'),
    join(home, '.cursor', 'skills'),
    join(home, '.agents', 'skills'),
  ],
  projectDirs: ['.grok/skills', '.claude/skills', '.cursor/skills', '.agents/skills'],
  moreFolders: async ({ home, roots, projectPath }) => {
    const config = tomlTables(await readText(join(roots.state, 'config.toml')))
    const plugins = config.get('plugins')
    const lastPart = (id: string) => id.split('/').at(-1) as string
    const enabled = new Set(tomlStrings(plugins, 'enabled').map(lastPart))
    for (const id of tomlStrings(plugins, 'disabled')) enabled.delete(lastPart(id))

    const folders: SkillFolder[] = []
    const commands = (dir: string, scope: SkillFolder['scope']) =>
      folders.push({ dir, scope, source: 'command', holds: 'files' })
    if (projectPath) {
      for (const dir of ['.grok', '.claude', '.agents'])
        commands(join(projectPath, dir, 'commands'), 'project')
    }
    commands(join(roots.state, 'commands'), 'global')
    for (const dir of ['.claude', '.agents']) commands(join(home, dir, 'commands'), 'global')
    for (const path of tomlStrings(config.get('skills'), 'paths')) {
      folders.push({
        dir: configuredFolder(path, home, roots.state),
        scope: 'global',
        source: 'folder',
      })
    }

    const places: (readonly [root: string, scope: SkillFolder['scope']])[] = []
    const parents = [
      ...(projectPath
        ? ['.grok', '.claude'].map((dir) => [join(projectPath, dir, 'plugins'), 'project'] as const)
        : []),
      [join(roots.state, 'plugins'), 'global'] as const,
      [join(home, '.claude', 'plugins'), 'global'] as const,
    ]
    for (const [parent, scope] of parents)
      for (const name of await namesIn(parent)) places.push([join(parent, name), scope])
    for (const root of await installedPlugins(roots.state)) places.push([root, 'global'])
    for (const path of tomlStrings(plugins, 'paths'))
      places.push([configuredFolder(path, home, roots.state), 'global'])
    for (const [root, scope] of places) {
      const found = await pluginSkillFolders({
        root,
        scope,
        manifests: ['plugin.json', '.grok-plugin/plugin.json', '.claude-plugin/plugin.json'],
        prefixed: false,
        commands: 'files',
      })
      folders.push(...found.filter((folder) => enabled.has(folder.plugin as string)))
    }
    folders.push({
      dir: join(roots.state, 'bundled', 'skills'),
      scope: 'global',
      source: 'builtin',
    })
    return folders
  },
  switchedOff: async ({ roots }) => {
    const config = tomlTables(await readText(join(roots.state, 'config.toml')))
    return tomlStrings(config.get('skills'), 'disabled')
  },
  namedBy: 'frontmatter',
  nested: true,
  perLaunchSwitch: unsupported(
    'Grok switches skills off only in its own config file, for every session at once.',
  ),
  typed: {
    skill: (name) => `/${name}`,
    // From the `availableCommands` its ACP server sends (`grok-acp/__fixtures__/live-frames.jsonl`).
    commands: (family) => (family === 'server' ? GROK_ACP_COMMANDS : []),
  },
}
