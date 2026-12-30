/** WHAT WAITS FOR THE PERSON on the Overseer's page (POD-165): blocked in gold, held in grey, each
 *  answered here without ending away mode. */
import type { OverseerEntryModel } from '@podium/client-graph/models'
import { overseerClock } from '@podium/client-graph/overseer-copy'
import type { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { observer } from '@podium/client-graph/react'
import { ChevronDown, ChevronRight, SquareTerminal } from 'lucide-react'
import { type JSX, useEffect, useRef, useState } from 'react'
import { StatusWord } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InlineError } from '@/components/ui/states'
import { FoldSpace } from '@/lib/motion'
import type { OverseerActions } from './OverseerView'

export const WaitingCards = observer(function WaitingCards({
  screen,
  actions,
}: {
  screen: OverseerScreen
  actions: OverseerActions
}): JSX.Element {
  const { waiting } = screen
  const items = (
    <section className="overseer-waits" aria-label="Waits for you">
      {waiting.map((entry) => (
        <WaitingCard
          key={entry.id}
          screen={screen}
          entry={entry}
          open={entry.entryId === screen.openItemId}
          onToggle={() => screen.toggleItem(entry.entryId)}
          actions={actions}
        />
      ))}
    </section>
  )
  return <FoldSpace owner={screen.run?.runId}>{waiting.length > 0 && items}</FoldSpace>
})

/** Sending locks the pressed button and the answered card leaves, so the keyboard goes on at the next
 *  card, else in the message box. A refused answer gives it back to the card. */
function focusAfter(dock: Element | null | undefined, card: HTMLElement | null, taken: boolean) {
  const at = document.activeElement
  if (at && at !== document.body && !card?.contains(at)) return
  const next = taken
    ? [...(dock?.querySelectorAll('.overseer-card') ?? [])].find((other) => other !== card)
    : card
  const target =
    next?.querySelector<HTMLElement>('.overseer-card-head') ??
    dock?.querySelector<HTMLElement>('textarea')
  target?.focus()
}

const WaitingCard = observer(function WaitingCard({
  screen,
  entry,
  open,
  onToggle,
  actions,
}: {
  screen: OverseerScreen
  entry: OverseerEntryModel
  open: boolean
  onToggle: () => void
  actions: OverseerActions
}): JSX.Element {
  const options = entry.onlyInSession ? [] : (entry.options ?? [])
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const card = useRef<HTMLDivElement>(null)
  const focused = screen.focusedId === entry.entryId
  useEffect(() => {
    if (focused) card.current?.scrollIntoView({ block: 'nearest' })
  }, [focused])
  const blocked = entry.kind === 'blocked'
  const busy = screen.pending !== null
  const problem = screen.problem?.about === entry.entryId ? screen.problem.message : null
  const Chevron = open ? ChevronDown : ChevronRight
  const { onlyInSession, sessionId } = entry
  const taskId = onlyInSession ? undefined : entry.issueId
  const inTerminal = screen.entryInTerminal(entry)
  const answer = async (words: string) => {
    const own = card.current
    const dock = own?.closest('.overseer-dock')
    const taken = await screen.answer(entry, words)
    if (taken) setText('')
    focusAfter(dock, own, taken)
  }
  return (
    <div ref={card} className="overseer-card" data-kind={entry.kind} data-open={open || undefined}>
      <button
        type="button"
        data-pressable
        className="overseer-card-head"
        aria-expanded={open}
        onClick={onToggle}
      >
        <StatusWord tone={blocked ? 'needs-you' : 'waiting'} className="flex-none">
          {blocked ? `Blocked on you since ${overseerClock(entry.createdAt)}` : 'Held for you'}
        </StatusWord>
        {!open && <span className="overseer-card-title">{entry.body}</span>}
        <Chevron size={14} aria-hidden="true" className="ml-auto flex-none text-text-dim" />
      </button>
      <FoldSpace>
        {open && (
          <div className="overseer-card-body">
            <h4>{entry.body}</h4>
            {entry.why && <p>{entry.why}</p>}
            {entry.needs && <p className="overseer-card-needs">{entry.needs}</p>}
            <div className="overseer-card-actions">
              {options.map((option, index) => (
                <Button
                  key={option}
                  size="sm"
                  variant={blocked && index === 0 ? 'default' : 'outline'}
                  className="overseer-option"
                  disabled={busy}
                  onClick={() => void answer(option)}
                >
                  {option}
                </Button>
              ))}
              {options.length > 0 && !typing && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setTyping(true)}>
                  Other answer
                </Button>
              )}
              {inTerminal && sessionId !== undefined ? (
                <Button
                  size="sm"
                  variant={blocked ? 'default' : 'outline'}
                  onClick={() => actions.openTerminal(sessionId)}
                >
                  <SquareTerminal aria-hidden="true" />
                  Answer in terminal
                </Button>
              ) : (taskId ?? sessionId) !== undefined ? (
                <Button
                  size="sm"
                  variant={!onlyInSession ? 'ghost' : blocked ? 'default' : 'outline'}
                  className={onlyInSession ? undefined : 'ml-auto'}
                  onClick={() =>
                    taskId !== undefined
                      ? actions.openIssue(taskId)
                      : actions.openSession(sessionId as string)
                  }
                >
                  {taskId !== undefined ? 'Open task' : 'Open session'}
                </Button>
              ) : null}
            </div>
            {!onlyInSession && (typing || options.length === 0) && (
              <form
                className="mt-2 flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  void answer(text)
                }}
              >
                <Input
                  aria-label="Your answer"
                  placeholder="Your answer"
                  value={text}
                  autoFocus={typing}
                  onChange={(event) => setText(event.target.value)}
                />
                <Button
                  type="submit"
                  variant={blocked && options.length === 0 ? 'default' : 'outline'}
                  disabled={busy || text.trim() === ''}
                >
                  Answer
                </Button>
              </form>
            )}
            {problem && <InlineError className="mt-2">{problem}</InlineError>}
          </div>
        )}
      </FoldSpace>
    </div>
  )
})
