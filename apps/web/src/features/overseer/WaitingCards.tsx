/** WHAT WAITS FOR THE PERSON on the Overseer's page (POD-165): blocked in gold, held in grey, each
 *  answered here without ending away mode. */
import type { OverseerEntryModel } from '@podium/client-graph/models'
import type { OverseerScreen } from '@podium/client-graph/overseer-screen'
import { observer } from '@podium/client-graph/react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { type JSX, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { OverseerActions } from './OverseerView'
import { overseerClock } from './overseer-time'

export const WaitingCards = observer(function WaitingCards({
  screen,
  actions,
}: {
  screen: OverseerScreen
  actions: OverseerActions
}): JSX.Element {
  // One card is open: the one the page was opened at, then what was pressed, else the first blocked.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined)
  const focused = screen.focusedId
  useEffect(() => {
    if (focused !== null) setChosen(focused)
  }, [focused])
  const first = screen.waiting[0]
  const openId = chosen === undefined && first?.kind === 'blocked' ? first.entryId : chosen
  return (
    <section className="overseer-waits" aria-label="Waits for you">
      {screen.waiting.map((entry) => (
        <WaitingCard
          key={entry.id}
          screen={screen}
          entry={entry}
          open={entry.entryId === openId}
          onToggle={() => setChosen(entry.entryId === openId ? null : entry.entryId)}
          actions={actions}
        />
      ))}
    </section>
  )
})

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
  const options = entry.options ?? []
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
  const { issueId, sessionId } = entry
  return (
    <div ref={card} className="overseer-card" data-kind={entry.kind} data-open={open || undefined}>
      <button type="button" className="overseer-card-head" aria-expanded={open} onClick={onToggle}>
        <span className="overseer-card-dot" aria-hidden="true" />
        <span className="overseer-card-label">
          {blocked ? `Blocked on you since ${overseerClock(entry.createdAt)}` : 'Held for you'}
        </span>
        {!open && <span className="overseer-card-title">{entry.body}</span>}
        <Chevron size={14} aria-hidden="true" className="ml-auto flex-none text-text-dim" />
      </button>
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
                onClick={() => void screen.answer(entry, option)}
              >
                {option}
              </Button>
            ))}
            {options.length > 0 && !typing && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setTyping(true)}>
                Other answer
              </Button>
            )}
            {(issueId ?? sessionId) !== undefined && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() =>
                  issueId !== undefined
                    ? actions.openIssue(issueId)
                    : actions.openSession(sessionId as string)
                }
              >
                {issueId !== undefined ? 'Open task' : 'Open session'}
              </Button>
            )}
          </div>
          {(typing || options.length === 0) && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void screen.answer(entry, text).then((taken) => taken && setText(''))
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
                size="sm"
                variant={blocked && options.length === 0 ? 'default' : 'outline'}
                className="h-8"
                disabled={busy || text.trim() === ''}
              >
                Answer
              </Button>
            </form>
          )}
          {problem && (
            <p role="alert" className="overseer-problem">
              {problem}
            </p>
          )}
        </div>
      )}
    </div>
  )
})
