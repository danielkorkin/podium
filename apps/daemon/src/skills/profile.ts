/**
 * A PROFILE'S SKILLS, AS NAMES TO LEAVE OUT. The server sends a start the skills its project's
 * profile keeps on (`SessionPosture.skillsOnly`). Agent programs only take names to leave out, and
 * only this machine knows what is installed, so the rest is worked out here, at each start.
 *
 * A profile decides about the skills that follow the person into every project. A name the project
 * itself or the agent program also has stays on.
 */
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  AGENT_MANIFESTS,
  HARNESS_KINDS,
  type HarnessAccountScope,
  type HarnessContext,
} from '@podium/harness'
import type { AgentKind } from '@podium/model'
import type { BuiltinHarnessKind, SessionPosture } from '@podium/protocol'
import {
  collectSkills,
  type FoundSkill,
  projectSubfolders,
  reportedSkills,
  skillFolders,
  subfoldersFor,
} from './list'

/** The checkout a folder is in, where agent programs look for the project's skills. */
export async function checkoutOf(cwd: string): Promise<string> {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (await stat(join(dir, '.git')).catch(() => undefined)) return dir
    if (dirname(dir) === dir) return cwd
  }
}

/** How long a start waits for the program's own list of its skills. */
const REPORT_WAIT_MS = 2_500

/** What a start knows of one agent program: its account, and where it is installed. */
export interface SkillAccount {
  readonly account: Pick<HarnessAccountScope, 'home' | 'roots'>
  readonly context?: HarnessContext | undefined
}

/** The names installed for one harness that a profile leaves out. */
async function skillsOutsideProfile(
  harness: BuiltinHarnessKind,
  cwd: string,
  only: readonly string[],
  { account, context }: SkillAccount,
  signal: AbortSignal,
): Promise<string[]> {
  const { skills } = AGENT_MANIFESTS[harness]
  const project = await checkoutOf(cwd)
  const [folders, below, reported] = await Promise.all([
    skillFolders(skills, account.home, account.roots, project),
    projectSubfolders(project, skills.projectDirs, signal),
    // One answer per version names built-in skills only, and a profile leaves those alone.
    skills.report?.perVersion
      ? []
      : Promise.race([reportedSkills(skills, context), delay(REPORT_WAIT_MS, [], { ref: false })]),
  ])
  const source = {
    harness,
    skills,
    folders: [...folders, ...subfoldersFor(skills, below)],
    reported,
  }
  const found = await collectSkills([source], signal)
  return namesOutside(found.skills, only)
}

/** The names among these skills that a profile keeping `only` leaves out. */
export function namesOutside(
  skills: readonly Pick<FoundSkill, 'name' | 'scope' | 'source'>[],
  only: readonly string[],
): string[] {
  const kept = new Set(only)
  for (const skill of skills)
    if (skill.scope === 'project' || skill.source === 'builtin') kept.add(skill.name)
  return [...new Set(skills.map((skill) => skill.name))].filter((name) => !kept.has(name))
}

/** A start's terms with the profile worked out: `skillsOff` alone, as every adapter reads it. */
export async function settleSkills(
  posture: SessionPosture,
  start: { readonly agentKind: AgentKind; readonly cwd: string },
  accountFor: (harness: BuiltinHarnessKind) => Promise<SkillAccount | undefined>,
  signal: AbortSignal,
): Promise<SessionPosture> {
  const { skillsOnly, ...rest } = posture
  const harness = HARNESS_KINDS.find((kind) => kind === start.agentKind)
  if (!skillsOnly || !harness) return rest
  if (!AGENT_MANIFESTS[harness].skills.perLaunchSwitch.supported) return rest
  const account = await accountFor(harness)
  if (!account) return rest
  const outside = await skillsOutsideProfile(harness, start.cwd, skillsOnly, account, signal)
  const skillsOff = [...new Set([...(rest.skillsOff ?? []), ...outside])].sort()
  return skillsOff.length > 0 ? { ...rest, skillsOff } : rest
}
