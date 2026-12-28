import type { MobxPool } from '@podium/client-graph'
import {
  type AgentRulePreview,
  agentRulePreview,
  promptRulePreview,
} from '@podium/client-graph/agent-rule-preview'
import type { IssueId } from '@podium/model/browser'
import { useCallback } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'

/** What my agent rules will do when I start this task (POD-12). */
export function useAgentRulePreview(issueId: IssueId): AgentRulePreview | undefined {
  const read = useCallback((pool: MobxPool) => agentRulePreview(pool, issueId), [issueId])
  return useWorklistPoolProjection(read, undefined)
}

/** What they will do with a new task this prompt starts (POD-59). */
export function usePromptRulePreview(
  prompt: string,
  repoId: string | undefined,
): AgentRulePreview | undefined {
  const read = useCallback(
    (pool: MobxPool) => promptRulePreview(pool, prompt, repoId),
    [prompt, repoId],
  )
  return useWorklistPoolProjection(read, undefined)
}
