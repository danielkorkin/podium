import type { GitHubChecksWire, GitHubCheckWire, GitHubPullSummaryWire } from '@podium/protocol'
import {
  Check,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  Clock3,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type LucideIcon,
  MessageSquareWarning,
  Minus,
  X,
} from 'lucide-react'
import type { JSX } from 'react'

type Tone = 'open' | 'done' | 'bad' | 'wait' | 'quiet'
interface Mark {
  readonly icon: LucideIcon
  readonly tone: Tone
  readonly label: string
}

/** A still, named mark. Beside its own words it is decoration, so those callers hide it. */
function Glyph({ mark, hidden }: { mark: Mark; hidden?: boolean }): JSX.Element {
  const Icon = mark.icon
  return hidden ? (
    <span className={`pgh-glyph pgh-tone-${mark.tone}`} aria-hidden="true">
      <Icon size={13} />
    </span>
  ) : (
    <span
      className={`pgh-glyph pgh-tone-${mark.tone}`}
      role="img"
      aria-label={mark.label}
      title={mark.label}
    >
      <Icon size={13} aria-hidden="true" />
    </span>
  )
}

const PULL: Record<GitHubPullSummaryWire['state'], Mark> = {
  open: { icon: GitPullRequest, tone: 'open', label: 'Open' },
  draft: { icon: GitPullRequestDraft, tone: 'quiet', label: 'Draft' },
  merged: { icon: GitMerge, tone: 'done', label: 'Merged' },
  closed: { icon: GitPullRequestClosed, tone: 'quiet', label: 'Closed' },
}
const ISSUE: Record<'open' | 'completed' | 'not-planned', Mark> = {
  open: { icon: CircleDot, tone: 'open', label: 'Open' },
  completed: { icon: CircleCheck, tone: 'done', label: 'Completed' },
  'not-planned': { icon: CircleSlash, tone: 'quiet', label: 'Not planned' },
}
const REVIEW: Record<GitHubPullSummaryWire['review'], Mark | null> = {
  none: null,
  required: { icon: CircleDashed, tone: 'quiet', label: 'Review needed' },
  approved: { icon: CircleCheck, tone: 'done', label: 'Approved' },
  'changes-requested': { icon: MessageSquareWarning, tone: 'wait', label: 'Changes requested' },
}
const CHECK: Record<GitHubCheckWire['state'], Mark> = {
  failing: { icon: X, tone: 'bad', label: 'Failing' },
  pending: { icon: Clock3, tone: 'wait', label: 'Running' },
  passing: { icon: Check, tone: 'done', label: 'Passing' },
  skipped: { icon: Minus, tone: 'quiet', label: 'Skipped' },
}

export const pullStateLabel = (state: GitHubPullSummaryWire['state']): string => PULL[state].label
export const issueStateLabel = (state: keyof typeof ISSUE): string => ISSUE[state].label
export const PullGlyph = ({
  state,
  hidden,
}: {
  state: GitHubPullSummaryWire['state']
  hidden?: boolean
}) => <Glyph mark={PULL[state]} hidden={hidden} />
export const IssueGlyph = ({ state, hidden }: { state: keyof typeof ISSUE; hidden?: boolean }) => (
  <Glyph mark={ISSUE[state]} hidden={hidden} />
)
export const CheckGlyph = ({ state }: { state: GitHubCheckWire['state'] }) => (
  <Glyph mark={CHECK[state]} />
)

/** "1 failing, 2 running, 14 passing". */
export function checksText(checks: GitHubChecksWire): string {
  return [
    checks.failed ? `${checks.failed} failing` : '',
    checks.pending ? `${checks.pending} running` : '',
    checks.passed ? `${checks.passed} passing` : '',
  ]
    .filter(Boolean)
    .join(', ')
}
export function ChecksGlyph({ checks }: { checks: GitHubChecksWire }): JSX.Element | null {
  if (checks.state === 'none') return null
  return <Glyph mark={{ ...CHECK[checks.state], label: `Checks: ${checksText(checks)}` }} />
}
export function ReviewGlyph({
  review,
  hidden,
}: {
  review: GitHubPullSummaryWire['review']
  hidden?: boolean
}): JSX.Element | null {
  const mark = REVIEW[review]
  return mark && <Glyph mark={mark} hidden={hidden} />
}
export const reviewLabel = (review: GitHubPullSummaryWire['review']): string | null =>
  REVIEW[review]?.label ?? null
