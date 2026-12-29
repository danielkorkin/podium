import type { TranscriptItem } from '@podium/model'
import { commandExecution, executionOutput, shellPromptText } from '../shared/execution.js'

/**
 * A COMMAND THE PERSON RAN IN CODEX'S SHELL MODE (POD-119, measured on 0.156.1).
 *
 * The rollout and the app-server describe the same item in two spellings
 * (`user_shell` / `userShell`, snake case / camel case) under one id. Both are
 * read here, so the live chat and the file name it alike: the command as the
 * person's own message, and one tool item for the run, which Codex updates in
 * place. Any other source is the model's command and yields nothing.
 */
export function codexShellItems(
  item: Readonly<Record<string, unknown>>,
  ts: string | undefined,
  turnId?: string,
): TranscriptItem[] {
  if (item.source !== 'user_shell' && item.source !== 'userShell') return []
  const command = shellCommandOfItem(item)
  if (typeof item.id !== 'string' || !command) return []
  const text = item.aggregated_output ?? item.aggregatedOutput
  const exitCode = item.exit_code ?? item.exitCode
  const done = item.status === 'completed' || item.status === 'failed'
  const { toolExecution, ...output } = done
    ? executionOutput(typeof text === 'string' ? text : undefined, {
        status: item.status === 'failed' ? 'failed' : 'completed',
        ...(typeof exitCode === 'number' ? { exitCode } : {}),
        ...durationOf(item),
      })
    : { toolExecution: { status: 'running' as const } }
  const at = ts ? { ts } : {}
  return [
    {
      id: codexShellPromptId(item.id),
      role: 'user',
      promptEntry: true,
      ...(turnId ? { harnessRef: [{ kind: 'codex-turn' as const, id: turnId }] } : {}),
      ...at,
      text: shellPromptText(command),
    },
    {
      id: item.id,
      role: 'tool',
      ...at,
      text: '',
      toolName: 'Bash',
      toolInput: command,
      toolUseId: item.id,
      ...output,
      toolExecution: { ...commandExecution(command), ...toolExecution },
    },
  ]
}

export const codexShellPromptId = (itemId: string): string => `${itemId}:prompt`

/** The command as typed, without the `zsh -lc` Codex runs it through. */
export function shellCommandOfItem(item: Readonly<Record<string, unknown>>): string | undefined {
  if (Array.isArray(item.command)) {
    const last: unknown = item.command.at(-1)
    return typeof last === 'string' ? last : undefined
  }
  const actions: readonly unknown[] = Array.isArray(item.commandActions) ? item.commandActions : []
  const only = actions.length === 1 ? (actions[0] as { command?: unknown } | null) : undefined
  if (typeof only?.command === 'string') return only.command
  return typeof item.command === 'string' ? item.command : undefined
}

function durationOf(item: Readonly<Record<string, unknown>>): { durationMs?: number } {
  if (typeof item.durationMs === 'number') return { durationMs: item.durationMs }
  const duration = item.duration as { secs?: unknown; nanos?: unknown } | null | undefined
  return typeof duration?.secs === 'number' && typeof duration.nanos === 'number'
    ? { durationMs: Math.round(duration.secs * 1000 + duration.nanos / 1e6) }
    : {}
}
