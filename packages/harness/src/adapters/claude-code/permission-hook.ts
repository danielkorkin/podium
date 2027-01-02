/**
 * CLAUDE CODE'S `PermissionRequest` HOOK AS THE ANSWER TO ITS PERMISSION PROMPT (POD-248).
 *
 * Observed on Claude Code 2.1.358: the prompt is on the screen while the hook waits. The hook's
 * answer closes it and decides this one call; a person who answers first closes the hook's
 * connection; no decision, an error or a timeout leaves the prompt as it is.
 *
 * ONE CALL ONLY. The program would also take `updatedInput` (another call than the one asked for)
 * and `updatedPermissions` (a rule that lasts). Neither is ever sent.
 */
import { MAX_PERMISSION_CAUTIONS } from '@podium/model/pending-interaction'
import type { TerminalPermissionHook } from '../../manifest.js'
import { hookEventName } from '../shared/hook-fields.js'
import { permissionAskOf, permissionSubject } from './instrumentation.js'

/** What somebody decides on is all of it, up to here. */
const INPUT_MAX = 8 * 1024

const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
/** The inputs of a shell call that change how it is run or shown, and not what it may do. */
const SHELL_INPUTS = new Set(['command', 'description', 'timeout', 'run_in_background'])

/** Where a tool looks or writes. */
const PLACES = new Set(['file_path', 'path', 'notebook_path', 'filePath', 'pattern', 'glob'])

/** What the call would do: a shell's command as it is; of another tool every place it names, as JSON
 *  when that is more than one field or none that says it alone. */
function subjectOf(input: unknown, toolName: string): string | undefined {
  const subject = permissionSubject(input)
  if (SHELL_TOOLS.has(toolName) || typeof input !== 'object' || input === null) return subject
  const places = Object.entries(input).filter(
    ([key, value]) => PLACES.has(key) && typeof value === 'string' && value !== '',
  )
  return places.length === 0 || (places.length === 1 && places[0]?.[1] === subject)
    ? subject
    : JSON.stringify(Object.fromEntries(places))
}

/** What the command alone does not say. The payload never says WHY the program asks; but in auto
 *  mode it asks only when its own check or a rule wants a person. */
function cautionsOf(payload: Record<string, unknown>, toolName: string): string[] {
  const input = payload.tool_input
  const set =
    SHELL_TOOLS.has(toolName) && typeof input === 'object' && input !== null
      ? Object.entries(input).filter(([key, value]) => value && !SHELL_INPUTS.has(key))
      : []
  const said = [
    ...set.map(([key]) =>
      key === 'dangerouslyDisableSandbox'
        ? 'It asks to run outside Claude Code’s sandbox.'
        : `It also sets “${key.slice(0, 60)}”.`,
    ),
    ...(payload.permission_mode === 'auto' ? ['Claude Code asks for a person here.'] : []),
  ]
  if (said.length <= MAX_PERMISSION_CAUTIONS) return said
  const kept = said.slice(0, MAX_PERMISSION_CAUTIONS - 1)
  return [...kept, `There are ${said.length - kept.length} more such notes.`]
}

/** The whole plan, from the request that precedes Claude's dialog about it. Claude ignores an allow
 *  in reply (measured, 2.1.358), so the verdict is given in the dialog. */
export function claudePlanFromHook(payload: unknown): string | undefined {
  if (hookEventName(payload) !== 'PermissionRequest') return undefined
  const post = payload as { tool_name?: unknown; tool_input?: { plan?: unknown } | null }
  const plan = post.tool_name === 'ExitPlanMode' ? post.tool_input?.plan : undefined
  return typeof plan === 'string' && plan.trim() ? plan : undefined
}

export const claudePermissionHook: TerminalPermissionHook = {
  request(payload) {
    if (hookEventName(payload) !== 'PermissionRequest') return undefined
    const post = payload as Record<string, unknown>
    const ask = permissionAskOf(post)
    if (!ask) return undefined
    const subject = subjectOf(post.tool_input, ask.toolName)
    const cautions = cautionsOf(post, ask.toolName)
    return {
      toolName: ask.toolName,
      ...(ask.detail ? { inputSummary: ask.detail } : {}),
      ...(subject && subject !== ask.detail ? { input: subject.slice(0, INPUT_MAX) } : {}),
      ...(subject && subject.length > INPUT_MAX ? { inputCut: true as const } : {}),
      ...(cautions.length > 0 ? { cautions } : {}),
    }
  },
  response: (decision) =>
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision:
          decision.behavior === 'allow'
            ? { behavior: 'allow' }
            : { behavior: 'deny', message: decision.message },
      },
    }),
}
