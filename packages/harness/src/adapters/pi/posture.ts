import { optionArgs } from '../../posture.js'
import {
  type PostureLaunch,
  type PostureRequest,
  type PostureResult,
  switchedOffNames,
  type UnmetRequirement,
} from '../../posture-types.js'
import { piSkillSwitch } from './skills.js'
import { piBlockedServersExtension } from './tools-extension.js'

/**
 * Pi's launch terms (POD-6858, docs/design/harness-session-posture.md §4.8).
 *
 * - Trust: `--approve`, in every launch mode. With a fresh home Pi asks
 *   "Trust project folder?" in every folder, an empty one included, and
 *   `--approve` removes the question (measured, 1.5.0).
 * - The Podium CLI: met by default. Pi has no approval gate: it never asks
 *   before it runs a tool.
 * - The mode: for the same reason Pi cannot be supervised, and has no mode a
 *   native pick could name. Autonomous is met by default.
 * - Quiet start: met. The update notice is a transcript line, not a menu.
 * - Skills switched off: a small extension of this launch (`piSkillSwitch`).
 * - Podium material: met by default (no gate on reads or on MCP tools).
 */
export function piPosture(launch: PostureLaunch, request: PostureRequest): PostureResult {
  const blocked = piBlockedServersExtension(
    switchedOffNames(request.grants, 'mcp'),
    request.runtimeDir,
  )
  // A client joins a run that already decided; `--no-skills` leaves nothing to switch.
  const skills =
    request.mode === 'client' || launch.args.includes('--no-skills')
      ? piSkillSwitch(undefined, '')
      : piSkillSwitch(request.posture.skillsOff, request.runtimeDir)
  return {
    launch: {
      // Before a `--` prompt boundary, or at the end (a turn's prompt rides
      // stdin).
      args: optionArgs(launch.args, ['--approve', ...skills.args, ...blocked.args]),
      env:
        request.context.installation.provenance === 'managed'
          ? { ...launch.env, PI_SKIP_VERSION_CHECK: '1' }
          : launch.env,
      files: [...launch.files, ...skills.files, ...blocked.files],
    },
    homeEdits: [],
    requestedMode: null,
    unmet: autonomyUnmet(request),
  }
}

function autonomyUnmet(request: PostureRequest): UnmetRequirement[] {
  const mode = request.posture.mode
  if (mode === 'autonomous') return []
  if (mode === 'supervised') {
    return [
      {
        requirement: 'autonomy',
        reason: 'Pi has no approval gate: it never asks before it runs a tool',
      },
    ]
  }
  return [
    {
      requirement: 'autonomy',
      reason: `Pi has no permission mode named "${mode.native}": it has no approval gate and never asks before it runs a tool`,
    },
  ]
}
