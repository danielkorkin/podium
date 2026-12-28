import { join } from 'node:path'
import {
  type HarnessSkills,
  type ReportedSkill,
  type SkillFolder,
  type SkillPlace,
  type SkillReport,
  supported,
} from '../../manifest.js'
import { asRecord, configuredFolder, readText, strings } from '../../skill-folders.js'
import { isOpencode2 } from './generation.js'
import { parseJsonc } from './home.js'

/** OpenCode's config files in one folder, as far as they can be read. */
async function configs(base: string): Promise<Record<string, unknown>[]> {
  return Promise.all(
    ['opencode.json', 'opencode.jsonc'].map(async (file) =>
      asRecord(parseJsonc(await readText(join(base, file)))),
    ),
  )
}

/**
 * Folders the person's or the project's config adds: a list, or `paths` in the
 * older form. A relative one is below the folder OpenCode works in, whichever
 * file names it (measured, 1.19.6), so without a project it is nowhere.
 */
async function configuredFolders(
  base: string,
  { home, projectPath }: SkillPlace,
  scope: SkillFolder['scope'],
): Promise<SkillFolder[]> {
  const folders: SkillFolder[] = []
  for (const { skills } of await configs(base)) {
    for (const path of strings(Array.isArray(skills) ? skills : asRecord(skills).paths)) {
      if (/^https?:/i.test(path)) continue
      if (!projectPath && !/^[~/]/.test(path)) continue
      folders.push({
        dir: configuredFolder(path, home, projectPath ?? home),
        scope: /^[~/]/.test(path) ? scope : 'project',
        source: 'folder',
      })
    }
  }
  return folders
}

/** The skills in the answer of `opencode debug skill`, or of OpenCode 2's server. */
export function parseOpencodeSkills(stdout: string): ReportedSkill[] {
  const list: unknown = JSON.parse(stdout)
  if (!Array.isArray(list)) return []
  return list.map(asRecord).flatMap((skill) => {
    const name = strings(skill.name)[0]
    const path = strings(skill.location ?? skill.path)[0] ?? ''
    if (!name) return []
    // `<built-in>` on 1.x, `skill://` on 2.x.
    const builtin = path === '' || path.startsWith('<') || path.startsWith('skill://')
    return {
      name,
      description: strings(skill.description)[0] ?? '',
      source: builtin ? ('builtin' as const) : ('folder' as const),
      path: builtin ? '' : path,
    }
  })
}

const SKILL_REPORT_MS = 8_000

/** The database and state in the empty folder the program is asked in. */
function ownStore(dir: string): Record<string, string> {
  return {
    XDG_DATA_HOME: join(dir, 'data'),
    XDG_STATE_HOME: join(dir, 'state'),
    OPENCODE_DB: join(dir, 'opencode.db'),
  }
}

/**
 * What OpenCode itself finds, web catalogs and skills its plugins add included
 * (measured, 1.19.6, a third of a second). In an empty folder, so no project's
 * plugins run, with its database and state there too.
 */
const opencodeSkillReport: SkillReport = {
  args: ['debug', 'skill'],
  env: ownStore,
  timeoutMs: SKILL_REPORT_MS,
  // OpenCode 2 has no such command: its server lists them (2.6.7).
  async ask(context, dir) {
    if (!isOpencode2(context.installation.version)) return undefined
    // Loaded here: it binds a command, which needs the registry this file is part of.
    const { queryOpencode2Server } = await import('./server-query-v2.js')
    return queryOpencode2Server(
      {
        context,
        why: 'lists skills without a prompt or a login',
        cwd: dir,
        env: ownStore(dir),
        path: '/api/skill',
        parse: (body) => parseOpencodeSkills(JSON.stringify(asRecord(JSON.parse(body)).data)),
      },
      SKILL_REPORT_MS,
    )
  },
  perVersion: false,
  parse: parseOpencodeSkills,
}

/** The skills OpenCode's own config denies by name. */
async function switchedOff({ roots, projectPath }: SkillPlace): Promise<string[]> {
  const rules: Record<string, unknown> = {}
  for (const base of [roots.config, projectPath]) {
    if (!base) continue
    for (const { permission } of await configs(base))
      Object.assign(rules, asRecord(asRecord(permission).skill))
  }
  return Object.keys(rules).filter((name) => rules[name] === 'deny' && !/[*?]/.test(name))
}

/**
 * OpenCode's folders and names as its own list has them (1.19.6); it also reads
 * Claude's and the shared ones.
 */
export const opencodeSkills: HarnessSkills = {
  globalDirs: (home, roots) => [
    ...(roots.config ? [join(roots.config, 'skills'), join(roots.config, 'skill')] : []),
    join(home, '.claude', 'skills'),
    join(home, '.agents', 'skills'),
  ],
  projectDirs: ['.opencode/skills', '.opencode/skill', '.claude/skills', '.agents/skills'],
  moreFolders: async (place) => [
    ...(place.projectPath ? await configuredFolders(place.projectPath, place, 'project') : []),
    ...(place.roots.config ? await configuredFolders(place.roots.config, place, 'global') : []),
  ],
  report: opencodeSkillReport,
  switchedOff,
  namedBy: 'frontmatter',
  nested: true,
  perLaunchSwitch: supported(true),
  typed: {
    // Its server's prompt call does not read commands, so there the model is asked in words.
    skill: (name, family) => (family === 'server' ? `Use the ${name} skill:` : `/${name}`),
    commands: () => [],
  },
}
