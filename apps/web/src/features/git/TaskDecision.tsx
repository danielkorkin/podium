import { useChatSends } from '@podium/client-core/react'
import { observer } from '@podium/client-graph/react'
import type { TaskDecisionView } from '@podium/client-graph/task-decision'
import type { JSX } from 'react'
import { OfferBar } from '@/features/chat/OfferBar'

/**
 * The task's decision, beside its diff: the offer an agent is waiting on, answered the way the
 * chat answers it (its prompt sent as a turn). Without an offer there is nothing to press here.
 */
export const TaskDecision = observer(function TaskDecision({
  view,
  landedOn,
}: {
  view: TaskDecisionView
  /** The branch the task's work is already in, if it is. */
  landedOn: string | null
}): JSX.Element {
  const { sendChat } = useChatSends()
  const { answered, waiting, working, next: session } = view
  const offer = session?.offer

  // It is answered only once the send went through: the bar shows a send on its way and one
  // that failed, and keeps the feedback that was typed.
  const send = async (prompt: string, at: string): Promise<void> => {
    if (!session) return
    await sendChat({ sessionId: session.sessionId, text: prompt, wake: false })
    view.answer(at)
  }

  return (
    <section className="diff-decision" aria-label="Decision" data-testid="task-decision">
      {working && (
        <p className="diff-decision-line" role="status">
          An agent is still working, so these changes may still grow.
          {!offer && answered === null && ' It has not asked for a decision.'}
        </p>
      )}
      {offer ? (
        <OfferBar offer={offer} disabled={false} onAction={send} holder={session?.sessionId} />
      ) : answered !== null ? (
        <p className="diff-decision-line" role="status">
          Sent to the agent.
        </p>
      ) : landedOn !== null ? (
        <p className="diff-decision-line">Already merged into {landedOn}.</p>
      ) : working ? null : (
        <p className="diff-decision-line">The agent has not asked for a decision.</p>
      )}
      {waiting.length > 1 && offer && (
        <p className="diff-decision-line">
          {waiting.length - 1 === 1
            ? 'Another agent on this task is waiting too.'
            : `${waiting.length - 1} more agents on this task are waiting too.`}
        </p>
      )}
    </section>
  )
})
