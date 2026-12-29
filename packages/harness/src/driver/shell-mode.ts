/**
 * SHELL MODE (POD-119): a person's `!command`, run by the harness's own shell
 * mode instead of being answered by the model. This table says which drivers
 * have one, as data, so machine inventory can report it before any session
 * exists. A driver that is not listed sends the text to the model as written.
 *
 *  - generic-pty: the `!` key on an empty prompt, then the command. Measured on
 *    Claude 2.1.358, Pi, Antigravity 1.6.5 and OpenCode 1.19.6; read from the
 *    program's source or docs for Codex, Grok and Cursor.
 *  - codex-app-server: `thread/shellCommand` (measured on 0.156.1).
 *  - opencode-server: `POST /session/{id}/shell` (measured on 1.19.6).
 *  - opencode2-server: `POST /api/session/{id}/shell` (measured on 2.7.0).
 *  - grok-acp: `_meta.bash_command` on the prompt's text block, as Grok's own
 *    TUI sends it (from its source).
 *  - claude-sdk is absent on purpose: measured on 2.1.358, stream-json input
 *    hands `!command` to the model as a prompt.
 */
import {
  ANTIGRAVITY_HARNESS_KIND,
  CLAUDE_CODE_HARNESS_KIND,
  CODEX_HARNESS_KIND,
  CURSOR_HARNESS_KIND,
  GROK_HARNESS_KIND,
  OPENCODE_HARNESS_KIND,
  PI_HARNESS_KIND,
  shellCommandIn,
} from '@podium/model'
import { isHumanInputOrigin } from '@podium/protocol/daemon'
import { canonicalDriverIdOf } from '../driver-alias.js'
import type { InputOrigin, TurnInput } from './turns.js'

const SHELL_MODE: Readonly<Record<string, readonly string[]>> = {
  'generic-pty': [
    CLAUDE_CODE_HARNESS_KIND,
    CODEX_HARNESS_KIND,
    OPENCODE_HARNESS_KIND,
    PI_HARNESS_KIND,
    GROK_HARNESS_KIND,
    ANTIGRAVITY_HARNESS_KIND,
    CURSOR_HARNESS_KIND,
  ],
  'codex-app-server': [CODEX_HARNESS_KIND],
  'opencode-server': [OPENCODE_HARNESS_KIND],
  'opencode2-server': [OPENCODE_HARNESS_KIND],
  'grok-acp': [GROK_HARNESS_KIND],
}

export function shellModeSupported(harness: string, driver: string): boolean {
  const id = canonicalDriverIdOf(driver)
  return Object.hasOwn(SHELL_MODE, id) && (SHELL_MODE[id]?.includes(harness) ?? false)
}

/**
 * The command a send asks the shell for, or undefined for an ordinary prompt.
 *
 * ONLY A PERSON'S WORDS. The command runs outside the agent's sandbox and
 * approvals, so text another agent or Podium itself wrote is never one.
 */
export function shellCommandOf(
  input: Pick<TurnInput, 'text' | 'attachments'>,
  origin: InputOrigin,
): string | undefined {
  if (!isHumanInputOrigin(origin) || input.attachments?.length) return undefined
  return shellCommandIn(input.text)
}
