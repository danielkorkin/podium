import { type HarnessEnvironment, resolveCredentialFilePath } from '../../manifest.js'
import { claudeCredentials } from './credentials.js'

/** The `.claude.json` layout entry: the file that holds `projects` and the MCP servers. */
const CLAUDE_STATE_FILE = claudeCredentials.files.find((file) => file.kind === 'claude-code-state')

/**
 * The `.claude.json` a Claude child reads: `join(CLAUDE_CONFIG_DIR || homedir(), '.claude.json')`
 * (read in the 2.1.323 bundle).
 */
export function claudeStateFile(home: string, env: HarnessEnvironment): string {
  if (!CLAUDE_STATE_FILE) throw new Error('Claude credentials declare no .claude.json layout')
  return resolveCredentialFilePath(
    { ...CLAUDE_STATE_FILE, homeEnvVar: 'CLAUDE_CONFIG_DIR' },
    home,
    {
      env,
    },
  )
}
