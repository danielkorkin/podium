/**
 * THE NEEDS-HUMAN BANNER — a question that belongs to a PERSON (POD-646).
 *
 * `asked.by` is server-authoritative precisely so "did a person or
 * an agent ask this?" stays answerable (`entities/issue.ts` note 2), and under
 * docs/multi-user-readiness.md §3.1.6 S3 attention routing is per-user by
 * construction — the question reaches ITS human, not a shared operator inbox.
 * So this banner does two things it did not do before the port:
 *
 *  1. It RENDERS whose attention is being asked, from the server's own
 *     `asked.attribution` pair — the asking actor and the human that actor works
 *     for. Not from a session lookup, not from the row's assignee.
 *  2. It still does not let the CLIENT assert the answering identity. Resolving
 *     sends `commands.resolveNeedsHuman`, whose payload is the issue id and
 *     nothing else; the authority stamps who answered from the transport. There
 *     is deliberately no "answering as…" control here, and adding one would be
 *     the client asserting identity that ADR 3 D7 makes the server's.
 *
 * The asking actor (`asked.by`, a bare SessionId) is still
 * shown when the attribution pair is absent — an older row genuinely knows only the
 * actor half, and showing one honest half beats fabricating the other.
 */
import { actorDisplayId, isFinished, needsYouLabel } from '@podium/model/browser'
import type { JSX } from 'react'
import type { IssueViewModel } from '@/app/store'
import { Button } from '@/components/ui/button'
import { useMemberRoster } from '@/lib/member-roster'
import { cn } from '@/lib/utils'
import type { IssuePageCommands } from '../issue-page-commands'
import { AttributionPair } from './AttributionPair'
import { issueObserver as observer } from './issue-observer'
import { personName } from './issue-provenance'

export const NeedsHumanBanner = observer(function NeedsHumanBanner({
  issue,
  busy,
  parked = false,
  commands,
}: {
  issue: IssueViewModel
  busy: boolean
  /** The shared rule does not count it yet: the task is blocked, not begun or over. */
  parked?: boolean
  commands: IssuePageCommands
}): JSX.Element | null {
  if (!issue.needsHuman) return null
  const asked = issue.asked
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
      data-testid="needs-human"
    >
      <div className="min-w-0 flex-1 basis-60">
        <p
          className={cn(
            'font-semibold type-secondary',
            parked ? 'text-muted-foreground' : 'text-attention',
          )}
        >
          {parked
            ? isFinished(issue)
              ? 'Not answered'
              : 'Not needed yet'
            : needsYouLabel(issue.asked?.question ? 'answer' : 'decide')}
        </p>
        <p className="mt-0.5 type-primary text-pretty text-foreground [overflow-wrap:anywhere]">
          {asked?.question || 'This task is flagged for you, without a question.'}
        </p>
        <NeedsHumanAsker issue={issue} />
      </div>
      <Button
        type="button"
        variant={parked ? 'outline' : 'default'}
        size="sm"
        disabled={busy}
        onClick={commands.resolveNeedsHuman}
      >
        Resolve
      </Button>
    </div>
  )
})

/** Who asked, and for whom — server fields only. */
const NeedsHumanAsker = observer(function NeedsHumanAsker({
  issue,
}: {
  issue: IssueViewModel
}): JSX.Element | null {
  const asked = issue.asked
  const roster = useMemberRoster()
  const nameOf = (id: string) => roster?.nameOf(id)
  const actor = asked?.attribution?.actor
  // A person asked for themselves: one name says it.
  if (actor?.kind === 'user')
    return (
      <p className="mt-0.5 type-secondary text-muted-foreground" data-testid="needs-human-asker">
        Asked by {personName(actorDisplayId(actor), nameOf)}
      </p>
    )
  if (asked?.attribution) {
    return (
      <p className="mt-0.5 flex flex-wrap items-baseline gap-1 type-secondary text-muted-foreground">
        <span>Asked by</span>
        <AttributionPair
          attribution={asked.attribution}
          nameOf={nameOf}
          className="type-secondary"
        />
      </p>
    )
  }
  const legacyAsker = asked?.by
  if (!legacyAsker) return null
  return (
    <p
      className="mt-0.5 type-secondary text-muted-foreground"
      data-testid="needs-human-asker-legacy"
    >
      Asked by session <span className="font-mono">{legacyAsker}</span>
    </p>
  )
})
