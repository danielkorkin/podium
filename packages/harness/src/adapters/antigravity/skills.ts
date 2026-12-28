import { dirname, join } from 'node:path'
import { type HarnessSkills, type SkillFolder, unsupported } from '../../manifest.js'
import {
  asRecord,
  configuredFolder,
  namesIn,
  pluginSkillFolders,
  readJson,
  strings,
} from '../../skill-folders.js'

/** The folders a `skills.json` adds. What it inherits from other files is not followed. */
async function manifestFolders(
  dir: string,
  base: string,
  home: string,
  scope: SkillFolder['scope'],
): Promise<SkillFolder[]> {
  const { entries } = await readJson(join(dir, 'skills.json'))
  return (Array.isArray(entries) ? entries.map(asRecord) : []).flatMap((entry) => {
    const path = strings(entry.path)[0]
    if (!path) return []
    const only = strings(entry.include_only)
    return {
      dir: configuredFolder(path, home, base),
      scope,
      source: 'folder' as const,
      except: strings(entry.exclude),
      ...(only.length > 0 ? { only } : {}),
    }
  })
}

/**
 * Antigravity's folders, from its docs and those it ships (1.6.4). A plugin's
 * skills keep their plain names.
 */
export const antigravitySkills: HarnessSkills = {
  globalDirs: (home, roots) => {
    const gemini = dirname(roots.state)
    return [
      join(gemini, 'config', 'skills'),
      join(home, '.agents', 'skills'),
      join(roots.state, 'skills'),
      join(gemini, 'skills'),
    ]
  },
  projectDirs: ['.agents/skills', '.agent/skills'],
  moreFolders: async ({ home, roots, projectPath }) => {
    const config = join(dirname(roots.state), 'config')
    const switches = asRecord((await readJson(join(config, 'config.json'))).plugins)
    const builtin = join(roots.state, 'builtin')
    const folders: SkillFolder[] = [
      ...(projectPath
        ? await manifestFolders(join(projectPath, '.agents'), projectPath, home, 'project')
        : []),
      ...(await manifestFolders(config, config, home, 'global')),
      { dir: join(builtin, 'skills'), scope: 'global', source: 'builtin' },
    ]
    for (const [dir, scope] of [
      ...(projectPath ? [[join(projectPath, '.agents', 'plugins'), 'project'] as const] : []),
      [join(config, 'plugins'), 'global'] as const,
      [join(builtin, 'plugins'), 'global'] as const,
    ]) {
      for (const name of await namesIn(dir)) {
        if (asRecord(switches[name]).enabled === false) continue
        folders.push(
          ...(await pluginSkillFolders({
            root: join(dir, name),
            scope,
            manifests: ['plugin.json'],
            prefixed: false,
          })),
        )
      }
    }
    return folders
  },
  namedBy: 'frontmatter',
  nested: false,
  perLaunchSwitch: unsupported(
    'Antigravity leaves skills out only through files in the project or your home, for every session at once.',
  ),
  // `agy --help`: slash commands and skills are expanded. Its own commands belong to its terminal.
  typed: { skill: (name) => `/${name}`, commands: () => [] },
}
