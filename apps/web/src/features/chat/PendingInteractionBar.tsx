import type { PendingInteractionAction, PendingInteractionCard } from '@podium/client-core/values'
import type { SessionId } from '@podium/model/browser'
import { OctagonAlert, ShieldAlert, SquareTerminal } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { type JSX, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAnswerFocus } from './answer-focus'
import { useAnswerSession } from './answer-session'
import { useOpenTerminal } from './open-terminal'
import { PlanApprovalCard } from './PlanApprovalCard'
import { usePoolInteractionCards } from './use-pool-notices'

/**
 * THE BLOCKED-SESSION BAR (POD-2414; spec §4).
 *
 * ---------------------------------------------------------------------------
 * WHY IT EXISTS AT ALL
 * ---------------------------------------------------------------------------
 * The PendingInteraction aggregate has been durable, deduped, feed-synced and
 * CLI-answerable since POD-2020, and no shell rendered it. §4's claim is that a
 * blocking ask "renders in the web UI, the Tray, mobile, and any attached CLI
 * simultaneously" — and until something drew it, the aggregate's whole promise
 * ("nothing blocks invisibly") held only for a person who happened to be at a
 * terminal running `podium interactions list`.
 *
 * ---------------------------------------------------------------------------
 * WHERE IT SITS, AND WHY IT IS NOT IN THE FEED
 * ---------------------------------------------------------------------------
 * Above the composer, below the transcript, permanently — not as a transcript
 * row. A row scrolls away, and an ask that scrolled away is the exact failure
 * this is here to fix. It occupies space only while a session is blocked, which
 * is the one moment its space is worth more than the transcript's.
 *
 * ---------------------------------------------------------------------------
 * IT RENDERS WHAT THE VIEWMODEL DECIDED
 * ---------------------------------------------------------------------------
 * Which buttons an ask offers, what the muted line says when it offers none,
 * and which asks the transcript's own AskUserQuestion card renders better are
 * all `pendingInteractionCards`' decisions, shared with mobile. This file is
 * layout, an answer (a `session.answer` record, POD-6415) and an error line.
 */
type BarProps = {
  sessionId: SessionId
  compact?: boolean
  /** The offer for a used-up plan is on screen for this session (POD-20). */
  limitOfferShown?: boolean
  /** Where a plan's file links open. */
  cwd?: string
  openFile?: (sessionId: SessionId, path: string) => void
}

export function PendingInteractionBar({
  sessionId,
  compact,
  limitOfferShown = false,
  cwd,
  openFile,
}: BarProps): JSX.Element | null {
  const cards = usePoolInteractionCards(sessionId)
  const answerSession = useAnswerSession()
  if (cards.length === 0) return null

  return (
    <div className={cn('relative z-[1] pt-2', compact ? 'px-3' : 'chat-composer-dock')}>
      <div className="flex max-h-[40dvh] flex-col has-data-[kind=plan-approval]:max-h-[62dvh] gap-2 overflow-y-auto overscroll-contain">
        {cards.map((card) =>
          card.plan !== undefined ? (
            <PlanApprovalCard
              key={card.id}
              card={card}
              plan={card.plan}
              sessionId={sessionId}
              answerSession={answerSession}
              {...(cwd !== undefined ? { cwd } : {})}
              {...(openFile ? { openFile } : {})}
            />
          ) : (
            <InteractionPrompt
              key={card.id}
              card={card}
              showTime={cards.length > 1}
              sessionId={sessionId}
              answerSession={answerSession}
              limitOfferShown={limitOfferShown}
            />
          ),
        )}
      </div>
    </div>
  )
}

// Keep progress and delivery errors with the request that owns them. Two
// tools can be waiting at once, and another viewer can settle either one.
const InteractionPrompt = observer(function InteractionPrompt({
  card,
  showTime,
  sessionId,
  answerSession,
  limitOfferShown,
}: {
  card: PendingInteractionCard
  showTime: boolean
  sessionId: SessionId
  answerSession: ReturnType<typeof useAnswerSession>
  limitOfferShown: boolean
}) {
  // Resume cannot get past a used-up plan, so beside the offer the card only points to it.
  const pointsToOffer = limitOfferShown && card.kind === 'recovery'
  const actions = pointsToOffer ? [] : card.actions
  const note = pointsToOffer
    ? 'The notice at the top of this session shows how to go on.'
    : card.note
  const openTerminal = useOpenTerminal()
  const inTerminal = !pointsToOffer && card.inTerminal === true && openTerminal !== undefined
  const promptId = useId()
  const cardRef = useRef<HTMLElement>(null)
  const answerFocus = useAnswerFocus()
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function answer(action: PendingInteractionAction) {
    if (sending !== null) return
    setSending(action.id)
    setError(null)
    const section = cardRef.current
    let delivered = false
    try {
      const sent = await answerSession(sessionId, {
        via: 'interaction',
        interactionId: card.id,
        answer: action.answer,
      })
      delivered = sent.ok
      if (!sent.ok) setError(sent.reason ?? 'Could not send that answer. Try again.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send that answer. Try again.')
    } finally {
      setSending(null)
      answerFocus(section, delivered)
    }
  }

  const Icon =
    card.kind === 'permission' || card.kind === 'elicitation' ? ShieldAlert : OctagonAlert
  return (
    <section
      aria-labelledby={promptId}
      ref={cardRef}
      tabIndex={-1}
      data-answer-card="request"
      data-testid="pending-interaction"
      data-kind={card.kind}
      className="focus-visible:-outline-offset-2 focus-visible:[outline:var(--focus-ring)] flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2.5 rounded-lg border border-attention/40 bg-attention/[0.06] px-3.5 py-3 [overflow-wrap:anywhere]"
    >
      <div className="min-w-0 flex-[1_1_17rem]" aria-live="polite">
        <div className="flex items-center gap-1.5 type-secondary font-medium text-attention">
          <Icon size={15} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0">{card.title}</span>
          {showTime && card.confirmationAt && (
            <time
              dateTime={card.confirmationAt}
              className="shrink-0 font-normal tabular-nums text-muted-foreground"
            >
              {new Date(card.confirmationAt).toLocaleTimeString()}
            </time>
          )}
        </div>
        <p
          id={promptId}
          className="mt-1 max-h-[9lh] overflow-y-auto whitespace-pre-wrap type-primary text-foreground"
        >
          {card.detail}
        </p>
        {note !== undefined && <p className="mt-1 type-secondary text-muted-foreground">{note}</p>}
      </div>
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action.id}
              type="button"
              data-testid={`pending-interaction-action-${action.id}`}
              aria-describedby={promptId}
              disabled={sending !== null}
              pending={sending === action.id}
              variant={
                action.tone === 'primary'
                  ? 'default'
                  : action.tone === 'danger' && card.kind !== 'elicitation'
                    ? 'destructive'
                    : 'outline'
              }
              className="h-auto min-h-8 max-w-full whitespace-normal px-3 py-1 pointer-coarse:min-h-11"
              onClick={() => void answer(action)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      )}
      {inTerminal && (
        <Button
          type="button"
          data-testid="pending-interaction-open-terminal"
          aria-describedby={promptId}
          className="pointer-coarse:min-h-11"
          onClick={openTerminal}
        >
          <SquareTerminal aria-hidden="true" />
          Answer in terminal
        </Button>
      )}
      {error !== null && (
        <p role="alert" className="basis-full type-secondary text-destructive">
          {error}
        </p>
      )}
    </section>
  )
})
