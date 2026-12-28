/**
 * WHICH AGENT PROFILE A TASK STARTS WITH when nobody chose one (POD-12).
 *
 * PERSONAL: the rules of the person a session runs for, like their default agent.
 * Two ordered lists. FIXED rules look at a task's labels, type, project and title
 * words; the first that matches decides, and any client can work out the same
 * answer ({@link matchFixedAgentRule}). DESCRIBED rules are plain sentences: only
 * when no fixed rule matches, the person's background model compares the task with
 * them (the server's `agent-profiles/routing.ts`).
 *
 * A rule names an agent profile, never a model: `resolveAgentSetup` stays the one
 * place that turns a profile into a harness, model and effort. It does not take the
 * profile's machine, because where a task runs is checked before its rule is known.
 *
 * A rule whose profile no longer exists still decides: the task starts with the default
 * agent, and the session says so.
 */
import { z } from 'zod'
import { isAgentFieldSet } from '../entities/agent-profile'
import { IssueType } from '../entities/issue-vocabulary'
import { RepoIdField } from '../ids/brands'

export const MAX_AGENT_RULES = 50
export const MAX_AGENT_RULE_TEXT = 500

const RuleId = z.string().min(1).max(64)
const ProfileId = z.string().min(1).max(256)
const Words = z.array(z.string().trim().min(1).max(100)).max(50).default([])

export const FixedAgentRule = z.object({
  id: RuleId,
  profileId: ProfileId,
  /** The task has one of these labels. An empty list is no condition, here and below. */
  labels: Words,
  types: z.array(IssueType).max(10).default([]),
  /** The task is in one of these projects. */
  repoIds: z.array(RepoIdField).max(200).default([]),
  /** The title has one of these, as whole words. */
  titleWords: Words,
})
export type FixedAgentRule = z.infer<typeof FixedAgentRule>

export const DescribedAgentRule = z.object({
  id: RuleId,
  profileId: ProfileId,
  /** The person's own words: "small copy and docs changes". */
  text: z.string().trim().min(1).max(MAX_AGENT_RULE_TEXT),
})
export type DescribedAgentRule = z.infer<typeof DescribedAgentRule>

export const AgentRules = z.object({
  fixed: z.array(FixedAgentRule).max(MAX_AGENT_RULES).default([]),
  described: z.array(DescribedAgentRule).max(MAX_AGENT_RULES).default([]),
})
export type AgentRules = z.infer<typeof AgentRules>

/** The stage of a start's effect record while the model reads the written rules. */
export const CHOOSING_AGENT_STAGE = 'choosing-agent'

/** What the rules may look at. */
export interface RoutableTask {
  readonly title: string
  readonly type?: string | null | undefined
  readonly labels?: readonly string[] | undefined
  readonly repoId?: string | null | undefined
}

/** How much of a task's text a trial takes: it travels in a request's address. */
export const MAX_AGENT_RULE_TRIAL_TEXT = 2_000

/** A task that need not exist, to test a person's saved rules against (POD-58). */
export const AgentRuleTrial = z.object({
  title: z.string().trim().min(1).max(500),
  text: z.string().max(MAX_AGENT_RULE_TRIAL_TEXT).default(''),
  labels: Words,
  type: IssueType.optional(),
  repoId: RepoIdField.optional(),
})
export type AgentRuleTrial = z.infer<typeof AgentRuleTrial>

/** Whether a task's own fields leave the agent open, so a rule may choose it. */
export function agentLeftOpen(fields: {
  agentProfileId?: string | null | undefined
  agent?: string | null | undefined
  model?: string | null | undefined
  effort?: string | null | undefined
}): boolean {
  return (
    !fields.agentProfileId &&
    !isAgentFieldSet(fields.agent) &&
    !isAgentFieldSet(fields.model) &&
    !isAgentFieldSet(fields.effort)
  )
}

const fold = (text: string): string => text.normalize('NFC').toLowerCase()

/** Text as its words, padded, so a phrase is found only where words begin and end. */
const words = (text: string): string =>
  ` ${fold(text)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .join(' ')} `

function hasWords(title: string, phrase: string): boolean {
  const wanted = words(phrase)
  return wanted.trim() !== '' && words(title).includes(wanted)
}

/** Every condition the rule sets must hold; one entry of each list is enough. */
export function fixedAgentRuleMatches(rule: FixedAgentRule, task: RoutableTask): boolean {
  const { labels, types, repoIds, titleWords } = rule
  if (labels.length + types.length + repoIds.length + titleWords.length === 0) return false
  if (labels.length > 0) {
    const has = new Set((task.labels ?? []).map(fold))
    if (!labels.some((label) => has.has(fold(label)))) return false
  }
  if (types.length > 0 && !types.some((type) => type === (task.type ?? 'task'))) return false
  if (repoIds.length > 0 && !repoIds.some((id) => id === task.repoId)) return false
  return titleWords.length === 0 || titleWords.some((phrase) => hasWords(task.title, phrase))
}

/** The first fixed rule that matches. */
export function matchFixedAgentRule(
  rules: AgentRules,
  task: RoutableTask,
): FixedAgentRule | undefined {
  return rules.fixed.find((rule) => fixedAgentRuleMatches(rule, task))
}

const oneOf = (values: readonly string[]): string =>
  values.length < 2
    ? (values[0] ?? '')
    : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`

/** A fixed rule in words: `label docs or guide, title has “typo”`. */
export function describeFixedAgentRule(
  rule: FixedAgentRule,
  repoName: (repoId: string) => string | undefined,
): string {
  const parts: string[] = []
  if (rule.labels.length > 0) parts.push(`label ${oneOf(rule.labels)}`)
  if (rule.types.length > 0) parts.push(`type ${oneOf(rule.types)}`)
  if (rule.repoIds.length > 0)
    parts.push(`project ${oneOf(rule.repoIds.map((id) => repoName(id) ?? 'unknown'))}`)
  if (rule.titleWords.length > 0)
    parts.push(`title has ${oneOf(rule.titleWords.map((word) => `“${word}”`))}`)
  return parts.join(', ')
}

/** Why no rule's profile was used and the normal default ran. */
export const AGENT_ROUTE_FALLBACKS = [
  'not-configured',
  'failed',
  'slow',
  'unsure',
  'no-match',
  'profile-gone',
  'cannot-run',
  'unreadable',
] as const
export type AgentRouteFallback = (typeof AGENT_ROUTE_FALLBACKS)[number]

/**
 * HOW A SESSION'S AGENT WAS CHOSEN, saved on the session in words, so it still reads
 * right after the rule or the profile changed. Absent: no rule was asked.
 */
export const AgentRoute = z.discriminatedUnion('by', [
  z.object({
    /** `rule`: a fixed rule matched. `model`: the background model picked a described one. */
    by: z.enum(['rule', 'model']),
    rule: z.string().max(4096),
    /** The profile's name at that moment. */
    profile: z.string().max(256),
  }),
  z.object({
    by: z.literal('default'),
    reason: z.enum(AGENT_ROUTE_FALLBACKS),
    /** The rule that did fit, when its profile could not be used. */
    rule: z.string().max(4096).optional(),
    profile: z.string().max(256).optional(),
  }),
])
export type AgentRoute = z.infer<typeof AgentRoute>

const FALLBACK_TEXT: Readonly<Record<AgentRouteFallback, string>> = {
  'not-configured': 'no background model is set up to read your written rules',
  failed: 'the background model could not read your written rules',
  slow: 'the background model took too long',
  unsure: 'the background model was not sure which rule fits',
  'no-match': 'no rule fits this task',
  'profile-gone': 'the agent profile of the rule that fits no longer exists',
  'cannot-run': 'the agent of the rule that fits is not installed or signed in on the machine',
  unreadable: 'your agent choice rules could not be read',
}

/** The one sentence every screen and the CLI show for a {@link AgentRoute}. */
export function agentRouteText(route: AgentRoute): string {
  if (route.by === 'default') {
    const fits = [route.profile && `profile ${route.profile}`, route.rule && `rule: ${route.rule}`]
    const which = fits.filter(Boolean).join(', ')
    return `Default agent: ${FALLBACK_TEXT[route.reason]}${which && ` (${which})`}`
  }
  return route.by === 'rule'
    ? `Profile ${route.profile}, by rule: ${route.rule}`
    : `Profile ${route.profile}, by written rule: ${route.rule}`
}
