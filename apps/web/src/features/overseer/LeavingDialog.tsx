/** LEAVING (POD-165): what the person says and changes for this time only, then away mode goes on
 *  in the same edit. The lasting choices are in Settings. */
import type { SessionView } from '@podium/client-core/session-values'
import type { PendingInteractionModel } from '@podium/client-graph/message-models'
import type { SessionModel } from '@podium/client-graph/models'
import {
  ACCEPT_HARD_TO_UNDO,
  AWAY_CHOICE_LABEL,
  AWAY_KIND_COPY,
  PERMISSIONS_ANSWERED,
} from '@podium/client-graph/overseer-copy'
import type { LeavingDraft, OverseerScreen } from '@podium/client-graph/overseer-screen'
import { observer } from '@podium/client-graph/react'
import {
  AWAY_CHOICES,
  AWAY_PROMPT_KINDS,
  type AwayChoice,
  MAX_AWAY_INSTRUCTIONS,
} from '@podium/model/browser'
import { type JSX, useRef } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ListRow } from '@/components/ui/list-row'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { InlineError, Notice } from '@/components/ui/states'
import { Textarea } from '@/components/ui/textarea'
import { sessionDisplayName } from '@/lib/WorkerLabel'
import type { OverseerActions } from './OverseerView'

const CHOICES = AWAY_CHOICES.map((value) => ({ value, label: AWAY_CHOICE_LABEL[value] }))

/** What stays held the whole time away, because nobody but the person can answer it. */
const OnlyInSession = observer(function OnlyInSession({
  screen,
  onOpen,
}: {
  screen: OverseerScreen
  onOpen: (ask: PendingInteractionModel) => void
}): JSX.Element | null {
  const { onlyInSession } = screen
  if (onlyInSession.length === 0) return null
  return (
    <Notice tone="warning" title={onlyInSessionLine(onlyInSession.length)}>
      <div className="-mx-2 max-h-32 overflow-y-auto">
        {onlyInSession.map((ask) => {
          const session = screen.sessionOf(ask)
          const name = sessionDisplayName(session as SessionModel & SessionView)
          return (
            <ListRow
              key={ask.id}
              title={name}
              subtitle={PROMPT_KIND_LABEL[ask.kind]}
              trailing="Open"
              onClick={() => onOpen(ask)}
            />
          )
        })}
      </div>
    </Notice>
  )
})

export const LeavingDialog = observer(function LeavingDialog({
  screen,
  actions,
}: {
  screen: OverseerScreen
  actions: OverseerActions
}): JSX.Element {
  const busy = screen.pending === 'away'
  // The window keeps what it showed while it closes.
  const last = useRef(screen.leaving)
  if (screen.leaving !== null) last.current = screen.leaving
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && screen.cancelLeaving()}>
      <DialogContent className="overseer-leaving sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Leave your agents to the Overseer</DialogTitle>
          <DialogDescription>
            It keeps them working and writes down what it does. What you choose here holds for this
            time only.
          </DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor="overseer-this-time">Anything for this time?</label>
          <Textarea
            id="overseer-this-time"
            rows={3}
            maxLength={MAX_AWAY_INSTRUCTIONS}
            placeholder="What matters most, and what to leave alone"
            value={draft.instructions}
            onChange={(event) => draft.setInstructions(event.target.value)}
          />
        </div>
        <div>
          <p className="overseer-leaving-head">
            Standing instructions
            <button
              type="button"
              className="overseer-link ml-auto"
              onClick={() => {
                screen.cancelLeaving()
                onSettings()
              }}
            >
              Edit
            </button>
          </p>
          <p className="overseer-faint line-clamp-2">{screen.standingInstructions || 'None.'}</p>
        </div>
        <div>
          <p className="overseer-leaving-head">When an agent asks</p>
          {AWAY_PROMPT_KINDS.map((kind) => (
            <div key={kind} className="overseer-choice">
              <span>
                {AWAY_KIND_COPY[kind].label}
                {kind === 'permissions' && (
                  <span className="overseer-faint block">{PERMISSIONS_ANSWERED}</span>
                )}
              </span>
              <Select
                items={CHOICES}
                value={draft.policy[kind]}
                onValueChange={(next) => next !== null && draft.choose(kind, next as AwayChoice)}
              >
                <SelectTrigger size="sm" aria-label={AWAY_KIND_COPY[kind].label}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
          {draft.policy.hardToUndo === 'accept' && (
            <p className="overseer-warn">{ACCEPT_HARD_TO_UNDO}</p>
          )}
        </div>
        <div className="overseer-choice">
          <label htmlFor="overseer-until">End away mode at (optional)</label>
          <Input
            id="overseer-until"
            type="time"
            className="w-28"
            value={draft.until}
            onChange={(event) => draft.setUntil(event.target.value)}
          />
        </div>
        {screen.problem?.about === 'away' && (
          <p role="alert" className="overseer-problem">
            {screen.problem.message}
          </p>
        )}
        <DialogFooter className="items-center">
          <p className="overseer-faint mr-auto">
            Your phone hears from it only when work is blocked on you.
          </p>
          <Button variant="ghost" disabled={busy} onClick={() => screen.cancelLeaving()}>
            Not yet
          </Button>
          <Button pending={busy} pendingLabel="Leaving…" onClick={() => void screen.leave()}>
            Leave now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

const LeavingForm = observer(function LeavingForm({
  screen,
  draft,
  busy,
  actions,
}: {
  screen: OverseerScreen
  draft: LeavingDraft
  busy: boolean
  actions: OverseerActions
}): JSX.Element {
  return (
    <DialogContent className="overseer-leaving sm:max-w-[460px]">
      <DialogHeader>
        <DialogTitle>Leave your agents to the Overseer</DialogTitle>
        <DialogDescription>
          It keeps them working and writes down what it does. What you choose here holds for this
          time only.
        </DialogDescription>
      </DialogHeader>
      <OnlyInSession
        screen={screen}
        onOpen={(ask) => {
          screen.cancelLeaving()
          if (screen.inTerminal(ask)) actions.openTerminal(ask.sessionId)
          else actions.openSession(ask.sessionId)
        }}
      />
      <div>
        <label htmlFor="overseer-this-time">Anything for this time?</label>
        <Textarea
          id="overseer-this-time"
          rows={3}
          maxLength={MAX_AWAY_INSTRUCTIONS}
          placeholder="What matters most, and what to leave alone"
          value={draft.instructions}
          onChange={(event) => draft.setInstructions(event.target.value)}
        />
      </div>
      <div>
        <p className="overseer-leaving-head">
          Standing instructions
          <Button
            size="xs"
            variant="ghost"
            className="-mr-2 ml-auto"
            onClick={() => {
              screen.cancelLeaving()
              actions.openSettings()
            }}
          >
            Edit
          </Button>
        </p>
        <p className="overseer-faint line-clamp-2">{screen.standingInstructions || 'None.'}</p>
      </div>
      <div>
        <p className="overseer-leaving-head">When an agent asks</p>
        {AWAY_PROMPT_KINDS.map((kind) => (
          <div key={kind} className="overseer-choice">
            <span>{AWAY_KIND_COPY[kind].label}</span>
            <Select
              items={CHOICES}
              value={draft.policy[kind]}
              onValueChange={(next) => next !== null && draft.choose(kind, next as AwayChoice)}
            >
              <SelectTrigger size="sm" aria-label={AWAY_KIND_COPY[kind].label}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHOICES.map((choice) => (
                  <SelectItem key={choice.value} value={choice.value}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
        {draft.policy.hardToUndo === 'accept' && (
          <p className="type-secondary text-pretty text-warning">{ACCEPT_HARD_TO_UNDO}</p>
        )}
      </div>
      <div className="overseer-choice">
        <label htmlFor="overseer-until">End away mode at (optional)</label>
        <Input
          id="overseer-until"
          type="time"
          className="w-28"
          value={draft.until}
          onChange={(event) => draft.setUntil(event.target.value)}
        />
      </div>
      {screen.problem?.about === 'away' && <InlineError>{screen.problem.message}</InlineError>}
      <DialogFooter className="items-center">
        <p className="overseer-faint mr-auto">
          Your phone hears from it only when work is blocked on you.
        </p>
        <Button variant="ghost" disabled={busy} onClick={() => screen.cancelLeaving()}>
          Not yet
        </Button>
        <Button pending={busy} pendingLabel="Leaving…" onClick={() => void screen.leave()}>
          Leave now
        </Button>
      </DialogFooter>
    </DialogContent>
  )
})
