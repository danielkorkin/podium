import { dirname, join } from 'node:path'
import {
  type ConfiguredToolsInput,
  isObject,
  jsonFile,
  projectFolders,
} from '../../configured-tools.js'
import {
  anyFileSays,
  exists,
  filesIn,
  hasDeviceProfile,
  type OwnCommandServer,
  type PolicyPlaces,
  policyPlaces,
} from '../../own-servers.js'
import { claudeConfiguredTools } from './configured-tools.js'
import { claudeStateFile } from './state-file.js'

const places = (): PolicyPlaces =>
  policyPlaces({
    darwin: '/Library/Application Support/ClaudeCode',
    other: '/etc/claude-code',
  })

/** Each folder and every one above it: Claude reads `.mcp.json` from those too. */
function withParents(folders: readonly string[]): string[] {
  const all = new Set<string>()
  for (let folder of folders) for (; !all.has(folder); folder = dirname(folder)) all.add(folder)
  return [...all]
}

/**
 * Whether a policy may go by a server's command. A deny rule on the original's command does not
 * stop the second definition, and an allow rule on it does not let it in (measured, 2.1.358).
 * `remote-settings.json` is Claude's copy of what an organization's server sent it.
 */
async function commandPolicy(
  input: ConfiguredToolsInput,
  folders: readonly string[],
  policy: PolicyPlaces,
): Promise<boolean> {
  const { roots } = input.context
  const config = roots.config ?? roots.state
  if (await exists(join(policy.system, 'managed-mcp.json'))) return true
  if (await hasDeviceProfile(policy, 'com.anthropic.claudecode.plist')) return true
  const settings = [
    join(policy.system, 'managed-settings.json'),
    ...(await filesIn(join(policy.system, 'managed-settings.d'))),
    join(config, 'remote-settings.json'),
    join(config, 'settings.json'),
    ...folders.flatMap((folder) => [
      join(folder, '.claude', 'settings.json'),
      join(folder, '.claude', 'settings.local.json'),
    ]),
  ]
  return await anyFileSays(settings, 'serverCommand')
}

/**
 * Claude Code's own command servers, from the account's `mcpServers`. The second definition
 * replaces the first one whole, so it repeats every field. `${VAR}` stays as written: Claude
 * fills it in there too.
 */
export async function claudeOwnCommandServers(
  input: ConfiguredToolsInput,
  policy: PolicyPlaces = places(),
): Promise<OwnCommandServer[]> {
  const state = (await jsonFile(claudeStateFile(input.context.home, input.context.env))) ?? {}
  if (!isObject(state.mcpServers)) return []
  const folders = withParents(projectFolders(input))
  const projects = isObject(state.projects) ? state.projects : {}
  const inProject = new Set<string>()
  for (const folder of folders) {
    const entry = projects[folder]
    const file = await jsonFile(join(folder, '.mcp.json'))
    for (const servers of [isObject(entry) ? entry.mcpServers : undefined, file?.mcpServers])
      if (isObject(servers)) for (const name of Object.keys(servers)) inProject.add(name)
  }
  const on = new Set(
    (await claudeConfiguredTools(input))
      .filter((tool) => tool.kind === 'mcp' && tool.scope === 'global' && tool.enabled)
      .map((tool) => tool.name),
  )
  const servers = Object.entries(state.mcpServers).flatMap(([name, server]) => {
    if (!on.has(name) || inProject.has(name) || !isObject(server)) return []
    const { type = 'stdio', command, args = [], env = {}, ...fields } = server
    if (type !== 'stdio' || typeof command !== 'string' || command === '') return []
    if (!isStrings(args) || !isObject(env) || !isStrings(Object.values(env))) return []
    return [
      {
        name,
        command,
        args,
        env: env as Record<string, string>,
        fields,
        identity: JSON.stringify(server),
      },
    ]
  })
  return servers.length > 0 && (await commandPolicy(input, folders, policy)) ? [] : servers
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
