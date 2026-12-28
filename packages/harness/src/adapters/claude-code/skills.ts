import { join } from 'node:path'
import {
  type HarnessCommand,
  type HarnessSkills,
  type ReportedSkill,
  type SkillFolder,
  type SkillPlace,
  type SkillReport,
  supported,
} from '../../manifest.js'
import { asRecord, namesIn, pluginSkillFolders, readJson, strings } from '../../skill-folders.js'

/** A plugin's skill, `<plugin>:<skill>`, in characters a permission rule takes literally. */
const PLUGIN_SKILL = /^[\p{L}\p{N}_./-]+(?::[\p{L}\p{N}_./-]+)+$/u

/**
 * Claude Code's switches for skills, by name (all measured, 2.1.358):
 *
 * - `skillOverrides: off` hides a skill from the agent and refuses it. It works
 *   for folders, command files, account skills and Claude's own, and does
 *   nothing for a plugin's.
 * - A plugin's skill is refused by a permission rule instead, in every
 *   permission mode. The agent still sees its name. The other way, switching
 *   the plugin off, would also take its hooks and tools.
 *
 * A name with a `:` may be of either kind, so it gets both.
 */
export function claudeSkillSettings(skillsOff: readonly string[] | undefined): {
  skillOverrides?: Record<string, 'off'>
  permissions?: { deny: string[] }
} {
  if (!skillsOff?.length) return {}
  const deny = skillsOff.filter((name) => PLUGIN_SKILL.test(name)).map((name) => `Skill(${name})`)
  return {
    skillOverrides: Object.fromEntries(skillsOff.map((name) => [name, 'off' as const])),
    ...(deny.length > 0 ? { permissions: { deny } } : {}),
  }
}

/** The plugins that are on, as the person's settings and then the project's say. */
async function enabledPlugins(state: string, projectPath?: string) {
  const personal = asRecord((await readJson(join(state, 'settings.json'))).enabledPlugins)
  const project: Record<string, unknown> = {}
  if (projectPath) {
    for (const file of ['settings.json', 'settings.local.json']) {
      const settings = await readJson(join(projectPath, '.claude', file))
      Object.assign(project, asRecord(settings.enabledPlugins))
    }
  }
  return { personal, all: { ...personal, ...project } as Record<string, unknown> }
}

/** Claude's plugins from a marketplace: installed, and on. */
async function marketplaceFolders({ roots, projectPath }: SkillPlace): Promise<SkillFolder[]> {
  const { personal, all } = await enabledPlugins(roots.state, projectPath)
  const installed = asRecord(
    (await readJson(join(roots.state, 'plugins', 'installed_plugins.json'))).plugins,
  )
  const folders: SkillFolder[] = []
  for (const [id, entries] of Object.entries(installed)) {
    if (all[id] !== true || !Array.isArray(entries)) continue
    const records = entries.map(asRecord)
    const here = records.find((entry) => projectPath && entry.projectPath === projectPath)
    const entry = here ?? records.find((record) => record.scope === 'user')
    const root = strings(entry?.installPath)[0]
    if (!root) continue
    folders.push(
      ...(await pluginSkillFolders({
        root,
        scope: personal[id] === true && !here ? 'global' : 'project',
        manifests: ['.claude-plugin/plugin.json'],
        name: id.split('@')[0] as string,
        prefixed: true,
        commands: 'commands',
      })),
    )
  }
  return folders
}

/** What the person's claude.ai account brings: skills, and plugins not switched off. */
async function accountFolders({ roots, projectPath }: SkillPlace): Promise<SkillFolder[]> {
  const folders: SkillFolder[] = []
  const skills = join(roots.state, 'skills', 'synced')
  for (const account of await namesIn(skills)) {
    folders.push({
      dir: join(skills, account),
      scope: 'global',
      source: 'account',
      prefix: 'anthropic-skills:',
    })
  }
  const { all } = await enabledPlugins(roots.state, projectPath)
  const plugins = join(roots.state, 'plugins', 'synced')
  for (const account of await namesIn(plugins)) {
    const manifest = await readJson(join(plugins, account, 'manifest.json'))
    const known = Array.isArray(manifest.plugins) ? manifest.plugins.map(asRecord) : []
    const present = await namesIn(join(plugins, account))
    for (const name of known.flatMap((plugin) => strings(plugin.name))) {
      if (all[`${name}@synced`] === false) continue
      // An update is written beside the old copy, as `<name>~g2`; the last one is in use.
      const folder = present
        .filter((entry) => entry === name || entry.startsWith(`${name}~`))
        .filter((entry) => !entry.endsWith('.json'))
        .at(-1)
      if (!folder) continue
      folders.push(
        ...(await pluginSkillFolders({
          root: join(plugins, account, folder),
          scope: 'global',
          manifests: ['.claude-plugin/plugin.json'],
          name,
          prefixed: true,
          commands: 'commands',
        })),
      )
    }
  }
  return folders
}

const ask = (id: string, subtype: string): string =>
  `${JSON.stringify({ type: 'control_request', request_id: id, request: { subtype } })}\n`

/**
 * The skills built into Claude Code, as it lists them for its model. Two
 * control requests on its stream: the context report names them (`built-in`),
 * the initialize answer describes them (measured, 2.1.358, two seconds). Its
 * config folder is a new, empty one, its key is made up and nobody answers on
 * its address, so no login is used, no model is asked and no hook, plugin or
 * server starts.
 */
const claudeSkillReport: SkillReport = {
  args: [
    '-p',
    '--input-format=stream-json',
    '--output-format=stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources=',
    '--strict-mcp-config',
  ],
  env: (dir) => ({
    CLAUDE_CONFIG_DIR: dir,
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
    ANTHROPIC_API_KEY: 'not-a-key',
    ANTHROPIC_AUTH_TOKEN: '',
    CLAUDE_CODE_OAUTH_TOKEN: '',
    CLAUDE_CODE_USE_BEDROCK: '',
    CLAUDE_CODE_USE_VERTEX: '',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
  }),
  stdin: ask('commands', 'initialize') + ask('context', 'get_context_usage'),
  timeoutMs: 12_000,
  perVersion: true,
  parse: parseClaudeBuiltins,
  commands: parseClaudeCommands,
}

const list = (value: unknown) => (Array.isArray(value) ? value.map(asRecord) : [])

/** The answers {@link claudeSkillReport} asks for, by request id. */
function reportAnswers(stdout: string): Record<string, Record<string, unknown>> {
  const answers: Record<string, Record<string, unknown>> = {}
  for (const line of stdout.split('\n')) {
    try {
      const { response } = asRecord(JSON.parse(line))
      const { request_id, response: answer } = asRecord(response)
      if (typeof request_id === 'string') answers[request_id] = asRecord(answer)
    } catch {
      // Startup notices are not answers.
    }
  }
  return answers
}

/** The built-in skills in the answers {@link claudeSkillReport} asks for. */
export function parseClaudeBuiltins(stdout: string): ReportedSkill[] {
  const answers = reportAnswers(stdout)
  const descriptions = new Map(
    list(answers.commands?.commands).map((command) => [command.name, command.description]),
  )
  return list(asRecord(answers.context?.skills).skillFrontmatter)
    .filter((skill) => skill.source === 'built-in')
    .flatMap((skill) => strings(skill.name))
    .map((name) => ({
      name,
      description: strings(descriptions.get(name))[0] ?? '',
      source: 'builtin' as const,
      path: '',
    }))
}

/**
 * `/clear` starts another conversation inside the same process, and Podium's chat does not follow it
 * (measured, 2.1.358): a terminal session's chat shows no later reply, and a headless session still
 * points at the old conversation. `/heapdump` is for debugging Claude itself.
 */
const CLAUDE_NOT_FROM_CHAT: ReadonlySet<string> = new Set(['clear', 'heapdump'])

/**
 * Claude's commands in the same answer. It is asked on its stream, so these are the ones that work
 * without its terminal (measured, 2.1.358): no `/resume` or `/login`. Left out: those it says are
 * gone, those only its own servers start, debugging aids, and {@link CLAUDE_NOT_FROM_CHAT}.
 */
export function parseClaudeCommands(stdout: string): HarnessCommand[] {
  return list(reportAnswers(stdout).commands?.commands).flatMap((command) => {
    const name = strings(command.name)[0]
    const description = strings(command.description)[0] ?? ''
    if (!name || command.builtin !== true || name.startsWith('__')) return []
    if (/^\(removed\)|server-launched/.test(description) || CLAUDE_NOT_FROM_CHAT.has(name))
      return []
    const argumentHint = strings(command.argumentHint)[0]
    return { name, description, ...(argumentHint ? { argumentHint } : {}) }
  })
}

/** Claude's commands that only start work or answer in the conversation, by what they do. */
const CLAUDE_WITHOUT_SCREEN: ReadonlySet<string> = new Set([
  'batch',
  'code-review',
  'compact',
  'debug',
  'deep-research',
  'init',
  'insights',
  'loop',
  'recap',
  'security-review',
  'simplify',
  'team-onboarding',
  'verify',
])

/** The skills Claude's own settings hide, the project's settings winning. */
async function switchedOff({ roots, projectPath }: SkillPlace): Promise<string[]> {
  const files = [
    join(roots.state, 'settings.json'),
    ...(projectPath
      ? ['settings.json', 'settings.local.json'].map((file) => join(projectPath, '.claude', file))
      : []),
  ]
  const overrides: Record<string, unknown> = {}
  for (const file of files)
    Object.assign(overrides, asRecord((await readJson(file)).skillOverrides))
  return Object.keys(overrides).filter((name) => overrides[name] === 'off')
}

/**
 * Claude reads its own folders only, not `.agents/skills`, and calls a skill
 * by its folder, whatever `SKILL.md` says (measured, 2.1.358). The skills built
 * into its program are in no folder, so the program is asked for those.
 */
export const claudeSkills: HarnessSkills = {
  globalDirs: (_home, roots) => [join(roots.state, 'skills')],
  projectDirs: ['.claude/skills'],
  moreFolders: async (place) => [
    {
      dir: join(place.roots.state, 'commands'),
      scope: 'global',
      source: 'command',
      holds: 'commands',
    },
    ...(place.projectPath
      ? [
          {
            dir: join(place.projectPath, '.claude', 'commands'),
            scope: 'project' as const,
            source: 'command' as const,
            holds: 'commands' as const,
          },
        ]
      : []),
    ...(await marketplaceFolders(place)),
    ...(await accountFolders(place)),
  ],
  report: claudeSkillReport,
  switchedOff,
  namedBy: 'folder',
  nested: false,
  perLaunchSwitch: supported(true),
  // Measured with `permissions.deny`, the only switch for plugin skills.
  pluginNamesStay: true,
  typed: {
    skill: (name) => `/${name}`,
    commands: () => [],
    withoutScreen: CLAUDE_WITHOUT_SCREEN,
  },
}
