import { join } from 'node:path'
import { type HarnessSkills, type LaunchFile, type SkillFolder, supported } from '../../manifest.js'
import { asRecord, configuredFolder, namesIn, readJson, strings } from '../../skill-folders.js'

/**
 * Pi's switch for skills: an extension of this launch that takes them out of
 * the list Pi is about to show its model, whichever folder, package or
 * extension they came from (measured, 1.5.0 and 1.12.0). `--no-skills` with a
 * `--skill` for each of the others would lose any that Podium did not find.
 * The person can still run one by typing `/skill:<name>`.
 */
export function piSkillSwitch(
  skillsOff: readonly string[] | undefined,
  dir: string,
): { args: string[]; files: LaunchFile[] } {
  if (!skillsOff?.length) return { args: [], files: [] }
  const path = join(dir, 'podium-skills.mjs')
  const contents = `// Written by Podium for this launch: the skills switched off for it.
const off = new Set(${JSON.stringify(skillsOff)})
export default function (pi) {
  pi.on('before_agent_start', (event) => {
    const skills = event.systemPromptOptions?.skills
    if (!Array.isArray(skills)) return
    for (let i = skills.length - 1; i >= 0; i -= 1) if (off.has(skills[i]?.name)) skills.splice(i, 1)
  })
}
`
  return { args: ['-e', path], files: [{ path, contents }] }
}

/** Where Pi keeps a package its settings name; undefined for a source it cannot be read from. */
function packageFolder(
  source: string,
  home: string,
  base: string,
): { dir: string; name: string } | undefined {
  const npm = /^npm:((?:@[^/@]+\/)?[^/@]+)(?:@.*)?$/.exec(source)
  if (npm) {
    const name = npm[1] as string
    return { dir: join(base, 'npm', 'node_modules', ...name.split('/')), name }
  }
  const git =
    /^(?:git:)?(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^@]+?)(?:\.git)?(?:@.*)?$/.exec(
      source,
    ) ?? /^git:(?:[^@/]+@)?([^/:]+)[/:]([^@]+?)(?:\.git)?(?:@.*)?$/.exec(source)
  if (git) {
    const [, host, path] = git as unknown as [string, string, string]
    if (path.split('/').includes('..')) return undefined
    return { dir: join(base, 'git', host, ...path.split('/')), name: path }
  }
  if (source.startsWith('npm:') || source.startsWith('git:')) return undefined
  const dir = configuredFolder(source, home, base)
  return { dir, name: dir.split(/[\\/]/).at(-1) as string }
}

/** The skills of the packages one settings file names, and of its own `skills` paths. */
async function settingsFolders(
  base: string,
  home: string,
  scope: SkillFolder['scope'],
): Promise<SkillFolder[]> {
  const settings = await readJson(join(base, 'settings.json'))
  const folders: SkillFolder[] = []
  for (const path of strings(settings.skills)) {
    // `!`, `+` and `-` narrow what other entries bring in.
    if (/^[!+-]/.test(path)) continue
    folders.push({ dir: configuredFolder(path, home, base), scope, source: 'folder' })
  }
  for (const entry of Array.isArray(settings.packages) ? settings.packages : []) {
    const source = strings(typeof entry === 'string' ? entry : asRecord(entry).source)[0]
    const filter = asRecord(entry).skills
    if (!source || (Array.isArray(filter) && filter.length === 0)) continue
    const at = packageFolder(source, home, base)
    if (!at || (await namesIn(at.dir)).length === 0) continue
    const declared = asRecord((await readJson(join(at.dir, 'package.json'))).pi).skills
    const paths = declared === undefined ? ['skills'] : strings(declared)
    for (const path of paths) {
      if (/^[!+-]/.test(path)) continue
      // A pattern names files below its fixed part.
      const fixed = path.split('/').filter((part) => part !== '.')
      const pattern = fixed.findIndex((part) => /[*?{[]/.test(part))
      folders.push({
        dir: join(at.dir, ...(pattern < 0 ? fixed : fixed.slice(0, pattern))),
        scope,
        source: 'plugin',
        plugin: at.name,
      })
    }
  }
  return folders
}

/**
 * Pi's folders as its `get_commands` reports them (1.12.0), with its packages'
 * and the loose Markdown files of its own folder. It reads a project's only in
 * a trusted project, which every Podium launch declares. Skills an extension
 * adds as it runs are in no folder.
 */
export const piSkills: HarnessSkills = {
  globalDirs: (home, roots) => [join(roots.state, 'skills'), join(home, '.agents', 'skills')],
  projectDirs: ['.pi/skills', '.agents/skills'],
  moreFolders: async ({ home, roots, projectPath }) => [
    ...(projectPath ? await settingsFolders(join(projectPath, '.pi'), home, 'project') : []),
    { dir: join(roots.state, 'skills'), scope: 'global', source: 'folder', holds: 'files' },
    ...(await settingsFolders(roots.state, home, 'global')),
  ],
  namedBy: 'frontmatter',
  nested: true,
  perLaunchSwitch: supported(true),
  typed: { skill: (name) => `/skill:${name}`, commands: () => [] },
}
