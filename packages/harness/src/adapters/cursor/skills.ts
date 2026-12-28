import { join } from 'node:path'
import { type HarnessSkills, type SkillFolder, unsupported } from '../../manifest.js'
import { namesIn, pluginSkillFolders } from '../../skill-folders.js'

/** Cursor's folders, from its docs. It keeps marketplace plugins where it does
 *  not document, so only the person's local plugins are found. */
export const cursorSkills: HarnessSkills = {
  globalDirs: (home, roots) => [
    join(roots.state, 'skills'),
    join(home, '.agents', 'skills'),
    join(home, '.claude', 'skills'),
    join(home, '.codex', 'skills'),
  ],
  projectDirs: ['.cursor/skills', '.agents/skills', '.claude/skills', '.codex/skills'],
  moreFolders: async ({ roots }) => {
    const folders: SkillFolder[] = []
    const plugins = join(roots.state, 'plugins', 'local')
    for (const name of await namesIn(plugins)) {
      folders.push(
        ...(await pluginSkillFolders({
          root: join(plugins, name),
          scope: 'global',
          manifests: ['.cursor-plugin/plugin.json', 'plugin.json'],
          prefixed: false,
        })),
      )
    }
    return folders
  },
  namedBy: 'frontmatter',
  nested: false,
  perLaunchSwitch: unsupported('Cursor has no known way to switch off one skill for a session.'),
  // From its docs. Its own commands belong to its terminal interface.
  typed: { skill: (name) => `/${name}`, commands: () => [] },
}
