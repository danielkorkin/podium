/**
 * WHICH SKILLS A PERSON'S AGENTS MAY USE, and the profiles that choose them. A profile can also
 * choose MCP servers and plugins (`tools`); `resolveAgentTools` applies that part.
 *
 * A skill is a folder with a `SKILL.md` that an agent program finds by itself,
 * in the person's home or in a project. Podium does not own those folders and
 * never edits them: it keeps the person's choices here and hands each agent
 * program the list to leave out when a session starts.
 *
 * PERSONAL, and set PER PROJECT. Switching a skill never changes another
 * project. What projects can share is a PROFILE: a named set of skills to have
 * on. A project uses one profile or none (every skill), and its own rules win
 * over it. A profile decides about the skills that follow the person into every
 * project; the project's own skills and those built into an agent program are
 * on until a rule switches them off.
 *
 * A project the person has set nothing for uses the DEFAULT profile. Choosing
 * another default is for future projects: the page first writes down the old
 * one for the projects that were following it (`withDefaultProfile`).
 *
 * Keyed by NAME: the same skill sits in several programs' folders and on several
 * machines, and its name is what every program switches it by.
 */
import { z } from 'zod'
import { HarnessAgent } from '../entities/agent'
import { type RepoId, RepoIdField } from '../ids/brands'
import { AgentToolSelection } from './agent-tools'

/**
 * A skill's name as its agent program lists it. `*` and `?` are out: OpenCode
 * matches names as patterns, so a name holding one would switch off others too.
 */
export const SkillName = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\p{Cc}*?]+$/u, 'not a skill name')

export const SkillRule = z.object({
  skill: SkillName,
  /** Only this agent program; absent: every one. It wins over the rule for every one. */
  harness: HarnessAgent.optional(),
  enabled: z.boolean(),
})
export type SkillRule = z.infer<typeof SkillRule>

/** Enough for every skill of a large collection. */
export const MAX_SKILL_RULES = 2_000

const SkillProfileId = z.string().min(1).max(64)

export const SkillProfile = z.object({
  id: SkillProfileId,
  name: z.string().trim().min(1).max(80),
  /** The skills that are on; every other one it decides about is off. */
  skills: z.array(SkillName).max(MAX_SKILL_RULES),
  /** The MCP servers and plugins that are on. Absent: the profile leaves them all as they are. */
  tools: AgentToolSelection.optional(),
})
export type SkillProfile = z.infer<typeof SkillProfile>

export const ProjectSkills = z.object({
  repoId: RepoIdField,
  /** Absent: every skill. One that no longer exists counts as absent. */
  profileId: SkillProfileId.optional(),
  rules: z.array(SkillRule).max(MAX_SKILL_RULES).default([]),
})
export type ProjectSkills = z.infer<typeof ProjectSkills>

export const SkillPreferences = z.object({
  projects: z.array(ProjectSkills).max(1_000).default([]),
  profiles: z.array(SkillProfile).max(100).default([]),
  /** The profile of a project with no entry above; empty: every skill. */
  defaultProfileId: z.string().max(64).default(''),
})
export type SkillPreferences = z.infer<typeof SkillPreferences>

/** A project's setup: its own, or for one never set up, the default. */
export function projectSkills(
  skills: SkillPreferences,
  repoId: RepoId | undefined,
): { readonly profile: SkillProfile | undefined; readonly rules: readonly SkillRule[] } {
  const own = skills.projects.find((project) => project.repoId === repoId)
  const id = own ? own.profileId : skills.defaultProfileId
  return { profile: skills.profiles.find((profile) => profile.id === id), rules: own?.rules ?? [] }
}

/** What a project's rules say of a skill; undefined: nothing, so its profile decides. */
export function skillRuleFor(
  rules: readonly SkillRule[],
  skill: string,
  harness: HarnessAgent | undefined,
): boolean | undefined {
  let every: boolean | undefined
  for (const rule of rules) {
    if (rule.skill !== skill) continue
    if (rule.harness === undefined) every = rule.enabled
    else if (rule.harness === harness) return rule.enabled
  }
  return every
}

/**
 * What one agent program gets in a project: the names to leave out and, with a
 * profile, the only names to keep among the skills a profile decides about.
 */
export function skillsForStart(
  skills: SkillPreferences,
  scope: { readonly harness: HarnessAgent; readonly repoId?: RepoId | undefined },
): { off: string[]; only?: string[] } {
  const { profile, rules } = projectSkills(skills, scope.repoId)
  const said = new Map<string, boolean>()
  for (const { skill } of rules) {
    const enabled = skillRuleFor(rules, skill, scope.harness)
    if (enabled !== undefined) said.set(skill, enabled)
  }
  const named = (enabled: boolean) => [...said].filter(([, on]) => on === enabled).map(([n]) => n)
  const off = named(false).sort()
  if (!profile) return { off }
  const only = new Set([...profile.skills, ...named(true)])
  for (const name of off) only.delete(name)
  return { off, only: [...only].sort() }
}

/**
 * The rules after a person switches a skill in a project, for every agent
 * program or for one. `base` is what the skill is without rules. A choice for
 * every program replaces the per-program ones: "off for all" must not leave one
 * on. An undefined `base` differs between programs, so the choice is kept. A choice that only repeats what would hold anyway is dropped.
 */
export function withSkillRule(
  rules: readonly SkillRule[],
  skill: string,
  harness: HarnessAgent | undefined,
  enabled: boolean,
  base: boolean | undefined,
): SkillRule[] {
  const rest = rules.filter(
    (rule) => rule.skill !== skill || (harness !== undefined && rule.harness !== harness),
  )
  if ((skillRuleFor(rest, skill, undefined) ?? base) === enabled) return rest
  return [...rest, { skill, ...(harness !== undefined ? { harness } : {}), enabled }]
}

/** One project set up, all others as they were. From then on it no longer follows the default. */
export function withProjectSkills(
  skills: SkillPreferences,
  repoId: RepoId,
  change: { readonly profileId?: string | undefined; readonly rules?: readonly SkillRule[] },
): SkillPreferences {
  const now = projectSkills(skills, repoId)
  const profileId = 'profileId' in change ? change.profileId : now.profile?.id
  const next: ProjectSkills = {
    repoId,
    ...(profileId ? { profileId } : {}),
    rules: [...(change.rules ?? now.rules)],
  }
  return {
    ...skills,
    projects: [...skills.projects.filter((project) => project.repoId !== repoId), next],
  }
}

/**
 * Another default, for future projects: each project there is now and that
 * follows the default keeps what it has.
 */
export function withDefaultProfile(
  skills: SkillPreferences,
  profileId: string,
  existing: readonly RepoId[],
): SkillPreferences {
  const kept = existing
    .filter((repoId) => !skills.projects.some((project) => project.repoId === repoId))
    .reduce((next, repoId) => withProjectSkills(next, repoId, {}), skills)
  return { ...kept, defaultProfileId: profileId }
}

/** Without a profile; the projects and the default that used it have every skill again. */
export function withoutProfile(skills: SkillPreferences, id: string): SkillPreferences {
  return {
    profiles: skills.profiles.filter((profile) => profile.id !== id),
    projects: skills.projects.map(({ profileId, ...project }) =>
      profileId === undefined || profileId === id ? project : { ...project, profileId },
    ),
    defaultProfileId: skills.defaultProfileId === id ? '' : skills.defaultProfileId,
  }
}
