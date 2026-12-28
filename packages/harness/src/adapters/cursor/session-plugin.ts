import { join } from 'node:path'
import type { LaunchFile } from '../../manifest.js'
import { commonMcpConfig, mcpServerEntries } from '../../mcp-servers.js'

/**
 * What Podium adds to one Cursor session, as a plugin folder it is pointed at (`--plugin-dir`):
 * a rule with the session's instructions and an `mcp.json` with its MCP servers. The folder is
 * the session's own, owner-only. `mcp.json` in a plugin is documented by Cursor and not
 * measured here. `--approve-mcps` is never sent: it would approve the repository's servers too.
 */
export function cursorSessionPlugin(
  runtimeDir: string | undefined,
  instructions: string | undefined,
  mcpConfig: string | undefined,
): { args: string[]; files: LaunchFile[] } {
  const servers = mcpServerEntries(
    mcpConfig,
    'malformed MCP config for cursor — refusing a run without its tools',
  )
  if (!instructions && servers.length === 0) return { args: [], files: [] }
  if (!runtimeDir) throw new Error('cursor launch requires an instruction runtime directory')
  const manifest = `${JSON.stringify(
    {
      name: 'podium-session-context',
      displayName: 'Podium Session Context',
      version: '1.0.0',
      description: 'Machine-authored instructions supplied by Podium for this session.',
      author: { name: 'Podium' },
      license: 'MIT',
    },
    null,
    2,
  )}\n`
  const files: LaunchFile[] = [
    { path: join(runtimeDir, '.cursor-plugin', 'plugin.json'), contents: manifest },
  ]
  if (instructions) {
    files.push({
      path: join(runtimeDir, 'rules', 'podium-session-context.mdc'),
      contents: `---\ndescription: Podium session context\nalwaysApply: true\n---\n\n${instructions}\n`,
    })
  }
  if (servers.length > 0) {
    files.push({ path: join(runtimeDir, 'mcp.json'), contents: commonMcpConfig(servers) })
  }
  return { args: ['--plugin-dir', runtimeDir], files }
}
