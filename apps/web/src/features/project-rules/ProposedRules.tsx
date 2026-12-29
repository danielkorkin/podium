/**
 * RULES PROPOSED FROM REPEATED CORRECTIONS (POD-8), in a project's Agent rules: each with the
 * sessions it was said in, to preview, edit and write, or to dismiss for good. Below them, what
 * was recorded and is no proposal, to delete. Only the person who said it sees any of it.
 */

import type { Correction } from '@podium/client-graph/corrections'
import type { ProjectRules } from '@podium/client-graph/project-rules'
import { observer } from '@podium/client-graph/react'
import { RULE_PROPOSALS } from '@podium/model/browser'
import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import { SwitchRow } from '@/features/settings/sections/shared'
import { settingsReceipt } from '@/features/settings/settings-receipt'

export type OpenSession = (sessionId: string) => void

const day = (at: string): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export const ProposedRules = observer(function ProposedRules({
  rules,
  onOpenSession,
}: {
  rules: ProjectRules
  onOpenSession?: OpenSession
}): JSX.Element | null {
  const { corrections, proposals, recorded } = rules
  const problem = corrections?.error ?? corrections?.found.error
  if (!corrections) return null
  const run = async (done: Promise<boolean>, receipt: string): Promise<void> => {
    if (await done) settingsReceipt(receipt)
  }
  return (
    <>
      <SwitchRow
        label="Suggest rules from my corrections"
        description={`In all your projects, agents record what you correct them on, as one sentence that only you see, and a correction from ${RULE_PROPOSALS.sessions} sessions is suggested here.${
          corrections.memoryOn ? '' : ' It needs memory, which you turned off in Settings > Memory.'
        }`}
        value={corrections.on}
        disabled={!corrections.memoryOn}
        onChange={(on) => corrections.turn(on)}
      />
      {proposals.map((correction) => (
        <div key={correction.id} className="settings-list-row" data-testid="rules-proposal">
          <span className="settings-micro">Suggested rule</span>
          <p className="settings-label break-words">{correction.text}</p>
          <SaidIn correction={correction} onOpenSession={onOpenSession} />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => rules.propose(correction)}>
              Preview…
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={corrections.pending !== null}
              onClick={() => void run(corrections.settle(correction.id, 'dismissed'), 'Dismissed')}
            >
              Dismiss
            </Button>
          </div>
        </div>
      ))}
      {problem && (
        <p className="settings-list-note settings-prose" role="alert">
          <span className="text-destructive">{problem}</span>
        </p>
      )}
      {recorded.length > 0 && (
        <details className="settings-list-note" data-testid="rules-recorded">
          <summary className="settings-label cursor-pointer">
            Recorded corrections ({recorded.length})
          </summary>
          <p className="settings-prose mt-1">
            What you corrected agents on in this project. Only you see these.
          </p>
          <ul>
            {recorded.map(({ correction, file }) => (
              <li key={correction.id} className="mt-3 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="settings-label break-words">{correction.text}</p>
                  {file && <p className="settings-prose">Already in {file}.</p>}
                  <SaidIn correction={correction} onOpenSession={onOpenSession} />
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Delete ${correction.text}`}
                  disabled={corrections.pending !== null}
                  onClick={() => void run(corrections.remove(correction.id), 'Deleted')}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
})

function SaidIn({
  correction: { sessions },
  onOpenSession,
}: {
  correction: Correction
  onOpenSession: OpenSession | undefined
}): JSX.Element {
  return (
    <p className="settings-prose mt-1 flex flex-wrap items-center gap-x-1">
      You said this in {sessions.length === 1 ? 'one session' : `${sessions.length} sessions`}:
      {sessions.map(({ sessionId, at }) => (
        <Button
          key={sessionId}
          variant="link"
          size="xs"
          className="px-1"
          aria-label={`Open the session of ${day(at)}`}
          onClick={() => onOpenSession?.(sessionId)}
        >
          {day(at)}
        </Button>
      ))}
    </p>
  )
}
