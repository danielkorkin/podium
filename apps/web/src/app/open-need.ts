import type { NeedsYouEntry } from '@podium/client-graph/worklist/needs-you'
import { asIssueId } from '@podium/model/browser'

/** Go to what needs me: the agent that waits, or the task when no agent does. */
export function openNeed(
  need: NeedsYouEntry,
  actions: {
    navigateToSession: (sessionId: string) => void
    setOpenIssueId: (id: ReturnType<typeof asIssueId>) => void
  },
): void {
  if (need.sessionId !== null) actions.navigateToSession(need.sessionId)
  else actions.setOpenIssueId(asIssueId(need.issueId))
}
