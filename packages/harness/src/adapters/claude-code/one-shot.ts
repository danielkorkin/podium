/**
 * One tool-less Claude Code turn for Podium's own model calls (credential management §9, §19
 * S5): `claude -p` on the login already in the home, which the CLI alone reads and refreshes.
 *
 * KNOWLEDGE, not mechanism: the argv and how its JSON answer reads. The daemon runs the process
 * (`apps/daemon/src/control/one-shot.ts`). No tools, settings, skills, MCP servers or saved
 * session: the turn answers text and leaves nothing behind. Replacing the system prompt and
 * loading no settings cuts Claude Code's own input from about 3,700 tokens to about 620.
 */

/** The alias of the small model: Claude Code resolves it to the newest one it knows. */
export const CLAUDE_ONE_SHOT_DEFAULT_MODEL = 'haiku'

export function claudeOneShotArgs(input: {
  model: string
  system: string
  effort: 'low' | 'medium' | 'high'
}): string[] {
  return [
    '-p',
    '--model',
    input.model,
    '--effort',
    input.effort,
    '--tools',
    '',
    '--system-prompt',
    input.system || 'Answer the request directly.',
    '--setting-sources',
    '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--output-format',
    'json',
  ]
}

export type ClaudeOneShotOutcome = { ok: true; text: string } | { ok: false; error: string }

/**
 * Read the CLI's `--output-format json` answer; `undefined` when it printed none. A refused
 * request keeps its HTTP status as `claude <status>: …`, the form credential health reads.
 */
export function parseClaudeOneShot(stdout: string): ClaudeOneShotOutcome | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const answer = parsed as { is_error?: unknown; result?: unknown; api_error_status?: unknown }
  const text = typeof answer.result === 'string' ? answer.result : ''
  if (answer.is_error === false && text) return { ok: true, text }
  const detail = text.slice(0, 400) || 'the turn ended without an answer'
  return {
    ok: false,
    error:
      typeof answer.api_error_status === 'number'
        ? `claude ${answer.api_error_status}: ${detail}`
        : `Claude Code: ${detail}`,
  }
}
