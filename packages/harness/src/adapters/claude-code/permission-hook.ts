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
import type { TerminalPermissionHook } from '../../manifest.js'
import { hookEventName } from '../shared/hook-fields.js'
import { permissionAskOf } from './instrumentation.js'

export const claudePermissionHook: TerminalPermissionHook = {
  request(payload) {
    if (hookEventName(payload) !== 'PermissionRequest') return undefined
    const ask = permissionAskOf(payload as Record<string, unknown>)
    return ask && { toolName: ask.toolName, ...(ask.detail ? { inputSummary: ask.detail } : {}) }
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
