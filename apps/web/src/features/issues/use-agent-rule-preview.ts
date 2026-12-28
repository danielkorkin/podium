import type { MobxPool } from '@podium/client-graph'
import { type AgentRulePreview, agentRulePreview } from '@podium/client-graph/agent-rule-preview'
import type { IssueId } from '@podium/model/browser'
import { useCallback } from 'react'
import { useWorklistPoolProjection } from '@/app/store-worklist-pool'

/** What my agent rules will do when I start this task (POD-12). */
export function useAgentRulePreview(issueId: IssueId): AgentRulePreview | undefined {
  const read = useCallback((pool: MobxPool) => agentRulePreview(pool, issueId), [issueId])
  return useWorklistPoolProjection(read, undefined)
}
