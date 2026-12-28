import { type PodiumGrants, switchedOffNames } from '../../posture-types.js'

/**
 * The settings keys that start a session without the person's own MCP servers and plugins:
 * `deniedMcpServers` (a denied server is not started, whichever file declares it) and
 * `enabledPlugins`. Both work from `--settings` and change no file of the person's (measured,
 * 2.1.358). Claude reads only the LAST `--settings` it is given, so a launch that already
 * passes one merges these keys into it. Empty when nothing is switched off.
 */
export function claudeToolSwitchSettings(
  grants: Pick<PodiumGrants, 'switchedOff'>,
): Record<string, unknown> {
  const servers = switchedOffNames(grants, 'mcp')
  const plugins = switchedOffNames(grants, 'plugin')
  return {
    ...(servers.length > 0
      ? { deniedMcpServers: servers.map((serverName) => ({ serverName })) }
      : {}),
    ...(plugins.length > 0
      ? { enabledPlugins: Object.fromEntries(plugins.map((name) => [name, false])) }
      : {}),
  }
}
