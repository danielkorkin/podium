/**
 * The harnesses that answer one prompt without tools on the login a machine holds, for Podium's own
 * model calls (`harness.one-shot`). The daemon runs the process
 * (`apps/daemon/src/control/one-shot.ts`); a harness that is not here has no such turn.
 */
import type { BuiltinHarnessKind } from '@podium/model'
import { claudeCodeDescriptor } from './claude-code/descriptor.js'
import {
  CLAUDE_ONE_SHOT_DEFAULT_MODEL,
  claudeOneShotArgs,
  parseClaudeOneShot,
} from './claude-code/one-shot.js'

export interface HarnessOneShot {
  readonly kind: BuiltinHarnessKind
  /** The program's name in a sentence for a person. */
  readonly label: string
  /** What `auto` runs. */
  readonly defaultModel: string
  args(input: { model: string; system: string; effort: 'low' | 'medium' | 'high' }): string[]
  /** The answer in what the program printed; `undefined` when it printed none. */
  parse(stdout: string): { ok: true; text: string } | { ok: false; error: string } | undefined
}

const ONE_SHOTS: readonly HarnessOneShot[] = [
  {
    kind: 'claude-code',
    label: claudeCodeDescriptor.label,
    defaultModel: CLAUDE_ONE_SHOT_DEFAULT_MODEL,
    args: claudeOneShotArgs,
    parse: parseClaudeOneShot,
  },
]

export function harnessOneShot(kind: string): HarnessOneShot | undefined {
  return ONE_SHOTS.find((candidate) => candidate.kind === kind)
}
