import { join } from 'node:path'
import { type HarnessSkills, type SkillFolder, supported } from '../../manifest.js'
import {
  namesIn,
  pluginSkillFolders,
  readText,
  tomlSkillsOff,
  tomlTables,
} from '../../skill-folders.js'

/** The skills of the plugins that `config.toml` has on. Codex keeps them by
 *  marketplace, plugin and version, and names each `<plugin>:<skill>`. */
async function pluginFolders(state: string): Promise<SkillFolder[]> {
  const folders: SkillFolder[] = []
  for (const [table, text] of tomlTables(await readText(join(state, 'config.toml')))) {
    const id = /^plugins\.([^@]+)@(.+)$/.exec(table)
    if (!id || !/^\s*enabled\s*=\s*true\b/m.test(text)) continue
    const [, name, marketplace] = id as unknown as [string, string, string]
    const versions = join(state, 'plugins', 'cache', marketplace, name)
    const version = (await namesIn(versions)).at(-1)
    if (!version) continue
    folders.push(
      ...(await pluginSkillFolders({
        root: join(versions, version),
        scope: 'global',
        manifests: ['.codex-plugin/plugin.json'],
        name,
        prefixed: true,
      })),
    )
  }
  return folders
}

/** Codex's folders and names as its app-server's `skills/list` reports them
 *  (0.156.1). `.system` holds the skills that come with Codex. */
export const codexSkills: HarnessSkills = {
  globalDirs: (home, roots) => [join(roots.state, 'skills'), join(home, '.agents', 'skills')],
  projectDirs: ['.agents/skills', '.codex/skills'],
  moreFolders: async ({ roots }) => [
    { dir: join(roots.state, 'skills', '.system'), scope: 'global', source: 'builtin' },
    ...(await pluginFolders(roots.state)),
  ],
  switchedOff: async ({ roots }) => tomlSkillsOff(await readText(join(roots.state, 'config.toml'))),
  namedBy: 'frontmatter',
  nested: true,
  perLaunchSwitch: supported(true),
  // Codex starts a skill by `$<name>` in any prompt. Its own commands exist only in its terminal
  // interface: the app-server hands `/compact` to the model as words.
  typed: { skill: (name) => `$${name}`, commands: () => [] },
}
