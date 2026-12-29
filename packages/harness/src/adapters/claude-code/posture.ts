import { join } from 'node:path'
import { optionArgs, plansAtLaunch } from '../../posture.js'
import type {
  HomeEdit,
  PodiumGrants,
  PostureLaunch,
  PostureRequest,
  PostureResult,
  UnmetRequirement,
} from '../../posture-types.js'
import { API_KEY_VARIABLE, claudeApprovedKeySuffix } from './home.js'
import { claudeSkillSettings } from './skills.js'
import { claudeStateFile } from './state-file.js'
import { claudeToolSwitchSettings } from './tool-switches.js'

/**
 * Claude Code's own permission modes, as `--permission-mode` takes them. A
 * native pick from this list passes through as itself; any other word is
 * reported as unmet autonomy.
 */
export const CLAUDE_PERMISSION_MODES: readonly string[] = [
  'default',
  'acceptEdits',
  'auto',
  'bypassPermissions',
  'plan',
  'dontAsk',
]

/**
 * Podium's two levels in Claude's words (§4.8). `default` is accepted by every
 * version (`manual` is only a newer alias for it). When auto mode is not
 * available to an account, Claude starts in `default` without an error and
 * says so in its init event: `requestedMode` is what Podium asked for, not
 * proof of the mode in force.
 */
const LEVEL_MODES = { supervised: 'default', autonomous: 'auto' } as const

/**
 * Claude Code's launch terms (POD-6858, docs/design/harness-session-posture.md §4.8).
 *
 * Every launch mode gets the same terms, because Claude takes all of them per
 * launch except folder trust:
 *
 * - `--permission-mode` for the session's mode, then one `--allowedTools=<rule>`
 *   per rule, both ahead of the `--` prompt boundary. The `=` form matters:
 *   `--allowedTools` is variadic, and the spaced form swallows a following
 *   prompt as a rule (measured, 2.1.322). The rules are the Podium CLI (Bash
 *   and, for Windows, PowerShell), reads in this session's uploads folder,
 *   and every tool of each of Podium's MCP servers. Allow rules merge with the
 *   person's own and replace none. No `--add-dir`: it grants editing.
 * - Planning first: `--permission-mode plan` for a terminal and a turn. The engine is switched
 *   over its own protocol instead (`set_permission_mode`), so approving a plan returns it to
 *   the mode above (measured, 2.1.358).
 * - Trust: one documented key, `projects[<repo>].hasTrustDialogAccepted`, in
 *   the `.claude.json` the child reads. Claude has no flag for it. The key on
 *   the main checkout also covers its linked worktrees.
 * - Terminal only, in the person's own folder: an API key this start delivers
 *   is approved in the same file ({@link keyApprovalEdits}).
 * - Terminal only: the feedback survey is switched off. The other startup
 *   notices are transcript lines, not menus; the settings keys that remove
 *   the bypass-mode confirmation ride the per-session settings file
 *   (`claudeHookSettings`).
 * - Skills switched off: `skillOverrides`, in an inline `--settings`. Of two
 *   `--settings` flags Claude reads only the last (measured, 2.1.358), so a
 *   terminal and a client get none here: a terminal's go into the per-session
 *   settings file its hook install writes (./instrumentation.ts).
 */
export function claudeCodePosture(launch: PostureLaunch, request: PostureRequest): PostureResult {
  const unmet: UnmetRequirement[] = []
  const mode = plansAtLaunch(request) ? 'plan' : claudePermissionMode(request.posture.mode)
  if (mode === null) {
    const native = request.posture.mode as { native: string }
    unmet.push({
      requirement: 'autonomy',
      reason: `Claude Code has no permission mode named "${native.native}", so it starts in the mode the person's own settings choose`,
    })
  }
  const options = [
    ...(mode !== null ? ['--permission-mode', mode] : []),
    ...allowRules(request.grants).map((rule) => `--allowedTools=${rule}`),
    ...switchArgs(launch, request),
  ]
  let env = launch.env
  const homeEdits = [trustEdit(request), ...keyApprovalEdits(request)]
  if (request.context.installation.provenance === 'managed')
    env = { ...env, DISABLE_AUTOUPDATER: '1' }
  if (request.context.installation.provenance === 'managed' && request.context.harnessHome) {
    // A terminal otherwise registers Podium's binary as the person's OS URL
    // handler. Keep the documented setting in the home Podium owns, alongside
    // trust, without replacing the per-session --settings file and its hooks.
    // https://code.claude.com/docs/en/settings-reference#disabledeeplinkregistration
    homeEdits.push({
      kind: 'json-key',
      file: join(request.context.harnessHome.dir, 'settings.json'),
      path: ['disableDeepLinkRegistration'],
      value: 'disable',
      serves: 'quiet-start',
      createIfMissing: true,
    })
  }
  if (request.mode === 'terminal') env = { ...env, CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1' }
  return {
    launch: {
      args: optionArgs(launch.args, options),
      env,
      files: launch.files,
    },
    homeEdits,
    requestedMode: mode,
    unmet,
  }
}

/**
 * The skills and tools an engine or a turn starts without. One `--settings` holds both: Claude
 * reads only the last. A terminal's are in the settings file its hook install writes
 * (`installClaudeCodeInstrumentation`).
 */
function switchArgs(launch: PostureLaunch, request: PostureRequest): string[] {
  if (request.mode !== 'engine' && request.mode !== 'turn') return []
  const settings = {
    ...claudeSkillSettings(request.posture.skillsOff),
    ...claudeToolSwitchSettings(request.grants),
  }
  if (Object.keys(settings).length === 0) return []
  // Fail where it is seen: a second flag would silently drop the first one's settings.
  if (launch.args.includes('--settings')) {
    throw new Error(
      'a Claude launch with its own --settings cannot also take skill or tool switches',
    )
  }
  return ['--settings', JSON.stringify(settings)]
}

/** The mode word a posture's level or native pick names, or null when Claude has no such mode.
 *  Also what a session returns to once its plan is approved (POD-120). */
export function claudePermissionMode(mode: PostureRequest['posture']['mode']): string | null {
  if (typeof mode === 'string') return LEVEL_MODES[mode]
  return CLAUDE_PERMISSION_MODES.includes(mode.native) ? mode.native : null
}

/** The mode a session works in outside plan mode: its own, or Claude's default when its own is
 *  plan mode or a word Claude does not have. */
export function claudeWorkMode(posture: PostureRequest['posture']): string {
  const mode = claudePermissionMode(posture.mode)
  return mode === null || mode === 'plan' ? 'default' : mode
}

/** The allow rules every Claude launch carries, in Claude's rule syntax. */
function allowRules(grants: PodiumGrants): string[] {
  const cli = grants.podiumCli.name
  return [
    `Bash(${cli} *)`,
    `PowerShell(${cli} *)`,
    // An absolute folder takes two slashes: `Read(/<abs>/**)` with one did not
    // match (measured, 2.1.322).
    `Read(/${posixFolder(grants.uploadsDir)}/**)`,
    ...grants.mcpServers.map((server) => `mcp__${mcpServerRuleName(server)}`),
  ]
}

/**
 * A folder in the form Claude matches path rules in: Claude normalises a
 * Windows path to POSIX before matching (`C:\Users\a` is `/c/Users/a`, vendor
 * permissions docs). No trailing separator.
 */
function posixFolder(dir: string): string {
  const drive = /^([A-Za-z]):[\\/]/.exec(dir)
  const posix = drive ? `/${drive[1]?.toLowerCase()}/${dir.slice(3).replaceAll('\\', '/')}` : dir
  return posix.length > 1 ? posix.replace(/\/+$/, '') : posix
}

/**
 * The server's name as it appears in Claude's tool names (`mcp__<server>__<tool>`):
 * Claude replaces every character outside `[A-Za-z0-9_-]` with `_`.
 */
function mcpServerRuleName(server: string): string {
  return server.replace(/[^A-Za-z0-9_-]/g, '_')
}

/**
 * Folder trust: the one documented key, in the `.claude.json` the child reads.
 * That file sits in the home unless the context selects a config folder:
 * Claude reads `join(CLAUDE_CONFIG_DIR || homedir(), '.claude.json')` (read in
 * the 2.1.323 bundle).
 *
 * A selected config folder is Podium's own agent home: its `.claude.json` does
 * not exist until Claude's first start there, so the edit may create it, and
 * the very first launch is trusted too. The person's own `~/.claude.json` is
 * never created by Podium.
 */
function trustEdit(request: PostureRequest): HomeEdit {
  const configDir = request.context.env.CLAUDE_CONFIG_DIR?.trim()
  const file = claudeStateFile(request.context.home, request.context.env)
  return {
    kind: 'json-key',
    file,
    path: ['projects', request.repoRoot ?? request.workdir, 'hasTrustDialogAccepted'],
    value: true,
    serves: 'workspace-trust',
    ...(configDir ? { createIfMissing: true as const } : {}),
  }
}

/**
 * THE API KEY THE PERSON CHOSE IN PODIUM IS APPROVED WHERE CLAUDE ASKS (POD-57).
 * A terminal Claude asks about an environment key it has no answer for, with
 * the cursor on No, and keeps a No for every later start. Picking the key in
 * Podium is the person's Yes, so this records what Claude writes for it: the
 * key's last 20 characters in `customApiKeyResponses.approved`, and not in
 * `rejected`. Only a delivered key: one from the person's own environment is
 * theirs to answer. `-p` and stream starts never ask, and a home Podium made
 * is prepared by ./home.ts.
 */
function keyApprovalEdits(request: PostureRequest): HomeEdit[] {
  const apiKey = request.deliveredEnv?.[API_KEY_VARIABLE]
  if (!apiKey || request.mode !== 'terminal' || request.context.harnessHome) return []
  return [
    {
      kind: 'json-list-entry',
      file: claudeStateFile(request.context.home, request.context.env),
      path: ['customApiKeyResponses', 'approved'],
      value: claudeApprovedKeySuffix(apiKey),
      notIn: ['customApiKeyResponses', 'rejected'],
      serves: 'quiet-start',
    },
  ]
}
