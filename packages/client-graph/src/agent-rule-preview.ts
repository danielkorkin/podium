/**
 * WHAT MY AGENT RULES WILL DO WITH A TASK I START (POD-12), before it starts. The fixed rules
 * give the server's own answer (one matcher, `@podium/model`); written rules are read by a model
 * only at the start, so here they are only announced.
 */
import {
  agentLeftOpen,
  describeFixedAgentRule,
  type IssueId,
  matchFixedAgentRule,
  promptTitle,
  type RoutableTask,
} from '@podium/model/browser'
import { LOADING } from './loading'
import { here, isGone } from './lookup'
import type { IssueModel } from './models'
import { myPreferences } from './per-user-records'
import type { MobxPool } from './pool'
import { agentProfileModels } from './workflow-views'

export type AgentRulePreview =
  | { readonly by: 'rule'; readonly rule: string; readonly profile: string }
  | { readonly by: 'written' }
  /** The rule that fits names a profile that no longer exists: the default agent starts. */
  | { readonly by: 'gone'; readonly rule: string }

const stored = (issue: IssueModel, field: string) =>
  issue.storedField(field) as string | null | undefined

/** Undefined: no rule of mine applies, something is chosen, or it is not known yet. */
export function agentRulePreview(pool: MobxPool, issueId: IssueId): AgentRulePreview | undefined {
  if (!hasRules(pool)) return undefined
  const issue = here(pool.model('issue', issueId))
  if (!issue) return undefined
  const open = agentLeftOpen({
    agentProfileId: stored(issue, 'agentProfileId'),
    agent: stored(issue, 'defaultAgent'),
    model: stored(issue, 'defaultModel'),
    effort: stored(issue, 'defaultEffort'),
  })
  if (!open || inheritsProfile(pool, issue) !== false) return undefined
  return previewOf(pool, issue)
}

/** The same for a new task that a prompt starts, before any task exists (POD-59). */
export function promptRulePreview(
  pool: MobxPool,
  prompt: string,
  repoId: string | undefined,
): AgentRulePreview | undefined {
  if (!prompt.trim() || !hasRules(pool)) return undefined
  return previewOf(pool, { title: promptTitle(prompt), type: 'task', labels: [], repoId })
}

/** That preview in words, for a box that starts a prompt; `agent` is what it shows, which starts
 *  when no rule chooses. */
export function rulePreviewText(preview: AgentRulePreview, agent: string): string {
  if (preview.by === 'rule')
    return `Your rule picks the profile ${preview.profile} for this task: ${preview.rule}. Pick an agent to override it.`
  if (preview.by === 'gone')
    return `${agent} starts: the agent profile of the rule that fits no longer exists (${preview.rule}).`
  return `Your written rules may pick another agent than ${agent}. Pick an agent to override them.`
}

/** What that box says instead once something in it was picked. */
export const RULES_SKIPPED_TEXT =
  'Your agent choice rules are skipped because you picked how this task runs.'

function hasRules(pool: MobxPool): boolean {
  const rules = myPreferences(pool)?.agentRules
  return rules !== undefined && rules.fixed.length + rules.described.length > 0
}

function previewOf(pool: MobxPool, task: RoutableTask): AgentRulePreview | undefined {
  const rules = myPreferences(pool)?.agentRules
  if (!rules) return undefined
  const profiles = new Map(agentProfileModels(pool).map(({ id, name }) => [id as string, name]))
  const fixed = matchFixedAgentRule(rules, task)
  if (fixed) {
    const rule = describeFixedAgentRule(
      fixed,
      (id) => here(pool.model('repo', id))?.name ?? undefined,
    )
    const profile = profiles.get(fixed.profileId)
    return profile === undefined ? { by: 'gone', rule } : { by: 'rule', rule, profile }
  }
  return rules.described.length > 0 ? { by: 'written' } : undefined
}

/** The server's rule (`inheritedAgentProfileId`): the nearest ancestor with a profile, or for a
 *  top-level task the root above the task it was discovered from. Undefined while one loads. */
function inheritsProfile(
  pool: MobxPool,
  issue: {
    readonly id: string
    readonly parentId?: string | null | undefined
    readonly deps?: readonly { readonly id: string; readonly type: string }[] | undefined
  },
): boolean | undefined {
  const origin = issue.parentId
    ? undefined
    : issue.deps?.find((dep) => dep.type === 'discovered-from')?.id
  const seen = new Set<string>([issue.id])
  let root = false
  for (let id = issue.parentId ?? origin; id && !seen.has(id); ) {
    seen.add(id)
    const at = pool.model('issue', id)
    if (at === LOADING) return undefined
    if (isGone(at)) break
    root = Boolean(stored(at, 'agentProfileId'))
    if (root && !origin) return true
    id = at.parentId ?? undefined
  }
  return root
}
