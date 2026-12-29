import { join } from 'node:path'
import { type ConfiguredToolsInput, tomlFile } from '../../configured-tools.js'
import {
  anyFileSays,
  exists,
  hasDeviceProfile,
  type OwnCommandServer,
  type PolicyPlaces,
  policyPlaces,
} from '../../own-servers.js'
import { codexConfiguredTools } from './configured-tools.js'

const places = (): PolicyPlaces => policyPlaces({ darwin: '/etc/codex', other: '/etc/codex' })

/** A name `codexMcpArgs` can write; it refuses the launch over any other. */
const BARE_NAME = /^[A-Za-z0-9_-]+$/

/** Codex can require a server's exact command. What an organization's server sent is cached in
 *  a form Podium does not read, so its being there is enough. */
async function commandPolicy(state: string, policy: PolicyPlaces): Promise<boolean> {
  return (
    (await hasDeviceProfile(policy, 'com.openai.codex.plist')) ||
    (await exists(join(state, 'cloud-config-bundle-cache.json'))) ||
    (await anyFileSays(
      [join(policy.system, 'requirements.toml'), join(policy.system, 'managed_config.toml')],
      'mcp_servers',
    ))
  )
}

/**
 * Codex's own command servers, from the `config.toml` in its home. A `-c` value merges into the
 * server's table, so only the command and its arguments are given: variables, folder, timeouts
 * and approvals stay where they are (measured, 0.156.1).
 */
export async function codexOwnCommandServers(
  input: ConfiguredToolsInput,
  policy: PolicyPlaces = places(),
): Promise<OwnCommandServer[]> {
  const { state } = input.context.roots
  const tables = await tomlFile(join(state, 'config.toml'))
  // One tool per name, the project's first: a name both have is not `global` here.
  const own = (await codexConfiguredTools(input)).filter(
    (tool) =>
      tool.kind === 'mcp' &&
      tool.scope === 'global' &&
      tool.transport === 'stdio' &&
      tool.enabled &&
      BARE_NAME.test(tool.name),
  )
  const servers = own.flatMap(({ name }) => {
    const parts = tables.filter(({ path }) => path[0] === 'mcp_servers' && path[1] === name)
    const { command, args = [] } = parts.find(({ path }) => path.length === 2)?.values ?? {}
    if (typeof command !== 'string' || command === '' || !Array.isArray(args)) return []
    return [{ name, command, args, identity: JSON.stringify(parts) }]
  })
  return servers.length > 0 && (await commandPolicy(state, policy)) ? [] : servers
}
