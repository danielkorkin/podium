import { useChatSends } from '@podium/client-core/react'
import type { IssueModel } from '@podium/client-graph'
import { observer } from '@podium/client-graph/react'
import type { JSX } from 'react'
import { useState } from 'react'
import { OfferBar } from '@/features/chat/OfferBar'

export type DecisionTask = Pick<IssueModel, 'sessions'>

/** An agent on this task is computing now, so its files can still change. */
export const agentWorking = (task: DecisionTask): boolean =>
  task.sessions.ready.some((session) => !session.archived && session.word === 'working')

/**
 * The task's decision, beside its diff: the offer an agent is waiting on, answered the way the
 * chat answers it (its prompt sent as a turn). Without an offer there is nothing to press here.
 */
export const TaskDecision = observer(function TaskDecision({
  task,
  landedOn,
}: {
  task: DecisionTask
  /** The branch the task's work is already in, if it is. */
  landedOn: string | null
}): JSX.Element {
  const { sendChat } = useChatSends()
  // The offer just answered. It stays up until the send went through: the bar shows a send
  // on its way and one that failed, and keeps the feedback that was typed.
  const [answered, setAnswered] = useState<string | null>(null)
  const waiting = task.sessions.ready
    .filter((session) => !session.archived && session.offer)
    .sort((a, b) => ((a.offer?.createdAt ?? '') < (b.offer?.createdAt ?? '') ? 1 : -1))
  const session = waiting.find((each) => each.offer?.createdAt !== answered)
  const offer = session?.offer
  const working = agentWorking(task)

  const send = async (prompt: string, at: string): Promise<void> => {
    if (!session) return
    await sendChat({ sessionId: session.sessionId, text: prompt, wake: false })
    setAnswered(at)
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
        <OfferBar offer={offer} disabled={false} onAction={send} />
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
