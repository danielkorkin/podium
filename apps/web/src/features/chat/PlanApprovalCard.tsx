import { type PendingInteractionCard, planChanges } from '@podium/client-core/values'
import type { SessionId } from '@podium/model/browser'
import { ListChecks, SquareTerminal } from 'lucide-react'
import { type JSX, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { renderMarkdown } from '@/lib/markdown'
import { useAnswerFocus } from './answer-focus'
import type { useAnswerSession } from './answer-session'
import { StableMarkdown } from './ChatBlockView'
import { useOpenTerminal } from './open-terminal'

const NOT_SENT = 'Could not send that answer. Try again.'
const nowhere = (): void => {}

/**
 * THE AGENT'S PLAN, TO APPROVE OR SEND BACK (POD-120). The plan reads as the document it is and
 * scrolls inside the card, so the buttons stay in reach however long it is. Asking for changes
 * opens a field in the card; what is written there goes back to the agent, which plans again.
 */
export function PlanApprovalCard({
  card,
  plan,
  sessionId,
  answerSession,
  cwd = '',
  openFile = nowhere,
}: {
  card: PendingInteractionCard
  plan: string
  sessionId: SessionId
  answerSession: ReturnType<typeof useAnswerSession>
  cwd?: string
  openFile?: (sessionId: SessionId, path: string) => void
}): JSX.Element {
  const titleId = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const cardRef = useRef<HTMLElement>(null)
  const answerFocus = useAnswerFocus()
  const openTerminal = useOpenTerminal()
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (changing) field.current?.focus()
  }, [changing])

  const send = async (id: string, answer: unknown): Promise<void> => {
    if (sending !== null) return
    setSending(id)
    setError(null)
    const section = cardRef.current
    let delivered = false
    try {
      const sent = await answerSession(sessionId, {
        via: 'interaction',
        interactionId: card.id,
        answer: answer as never,
      })
      delivered = sent.ok
      if (!sent.ok) setError(sent.reason ?? NOT_SENT)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : NOT_SENT)
    } finally {
      setSending(null)
      answerFocus(section, delivered)
    }
  }
  const approvals = card.actions.filter((action) => action.id !== 'reject')
  const press =
    'h-auto min-h-8 max-w-full whitespace-normal px-3 py-1 text-xs pointer-coarse:min-h-11'

  return (
    <section
      aria-labelledby={titleId}
      ref={cardRef}
      tabIndex={-1}
      data-answer-card="request"
      data-testid="pending-interaction"
      data-kind={card.kind}
      className="focus-visible:-outline-offset-2 focus-visible:[outline:var(--focus-ring)] flex min-h-0 flex-col overflow-hidden rounded-lg border border-primary/35 bg-card shadow-sm"
    >
      <header className="flex flex-none items-center gap-2 border-b border-hairline-soft bg-primary/[0.07] px-3.5 py-2.5">
        <ListChecks size={15} aria-hidden="true" className="flex-none text-primary" />
        <h3 id={titleId} className="min-w-0 text-[13px] font-semibold text-text-strong">
          {card.title}
        </h3>
      </header>
      <section
        aria-label="The plan"
        // Scrolls by keyboard too.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region must be reachable.
        tabIndex={0}
        className="min-h-[6rem] flex-[0_1_auto] overflow-y-auto overscroll-contain px-4 py-3 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <StableMarkdown
          html={renderMarkdown(plan)}
          sessionId={sessionId}
          cwd={cwd}
          openFile={openFile}
        />
      </section>
      <footer className="flex flex-none flex-col gap-2 border-t border-hairline-soft px-3.5 py-2.5">
        {card.actions.length === 0 ? (
          // Answered, and on its way to the agent's machine; or only its terminal can answer it.
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className="text-xs text-muted-foreground">
              {card.note}
            </p>
            {card.inTerminal && openTerminal && (
              <Button
                type="button"
                data-testid="pending-interaction-open-terminal"
                className={press}
                onClick={openTerminal}
              >
                <SquareTerminal aria-hidden="true" />
                Answer in terminal
              </Button>
            )}
          </div>
        ) : changing ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void send('changes', planChanges(feedback))
            }}
          >
            <Textarea
              ref={field}
              value={feedback}
              aria-label="What to change in the plan"
              placeholder="What should change?"
              rows={2}
              className="max-h-32 min-h-14 resize-none text-[13px]"
              onChange={(event) => setFeedback(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setChanging(false)
                } else if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  void send('changes', planChanges(feedback))
                }
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                data-testid="plan-send-changes"
                disabled={sending !== null}
                pending={sending === 'changes'}
                className={press}
              >
                {feedback.trim() ? 'Send changes' : 'Keep planning'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={sending !== null}
                className={press}
                onClick={() => setChanging(false)}
              >
                Back
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            {approvals.map((action) => (
              <Button
                key={action.id}
                type="button"
                data-testid={`pending-interaction-action-${action.id}`}
                disabled={sending !== null}
                pending={sending === action.id}
                variant={action.tone === 'primary' ? 'default' : 'outline'}
                className={press}
                onClick={() => void send(action.id, action.answer)}
              >
                {action.label}
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              data-testid="plan-request-changes"
              disabled={sending !== null}
              className={press}
              onClick={() => setChanging(true)}
            >
              Request changes
            </Button>
          </div>
        )}
        {error !== null && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </footer>
    </section>
  )
}
