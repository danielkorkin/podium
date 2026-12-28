import { referenceView } from '@podium/client-graph/issue-reference'
import { LOADING } from '@podium/client-graph/loading'
import { observer } from '@podium/client-graph/react'
import { asIssueId } from '@podium/model/browser'
import type { GitHubLabelWire } from '@podium/protocol'
import { ExternalLink } from 'lucide-react'
import type { JSX } from 'react'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { IssueReference } from '@/components/IssueReference'
import { buttonVariants } from '@/components/ui/button'
import { useProjectGitHub } from './github-access'

/** A Podium task as every other screen names it. As a button it opens the task. */
export const TaskReference = observer(function TaskReference({
  id,
  opens = false,
  showTitle = false,
}: {
  id: string
  opens?: boolean
  showTitle?: boolean
}): JSX.Element | null {
  const pool = useWorklistPool()
  const { openTask } = useProjectGitHub()
  const model = pool ? referenceView(pool).readById(id) : undefined
  if (!model || model === LOADING) return null
  const reference = <IssueReference model={model} showTitle={showTitle} size={12} />
  return opens ? (
    <button
      type="button"
      data-pressable
      className="pgh-task"
      aria-label={`Open task ${model.accessibleLabel}`}
      onClick={() => openTask(asIssueId(id))}
    >
      {reference}
    </button>
  ) : (
    reference
  )
})

const HEX = /^[0-9a-f]{6}$/i
/** GitHub's label colour is shown as a dot only; the name keeps the app's own ink. */
export function Labels({
  labels,
  max = labels.length,
}: {
  labels: readonly GitHubLabelWire[]
  max?: number
}): JSX.Element | null {
  if (labels.length === 0) return null
  const rest = labels.length - max
  return (
    <span className="pgh-labels">
      {labels.slice(0, max).map((label) => (
        <span key={label.name} className="pgh-label">
          <span
            className="pgh-label-dot"
            style={HEX.test(label.color) ? { background: `#${label.color}` } : undefined}
            aria-hidden="true"
          />
          <span className="pgh-label-name">{label.name}</span>
        </span>
      ))}
      {rest > 0 && (
        <span
          className="pgh-label"
          title={labels
            .slice(max)
            .map((label) => label.name)
            .join(', ')}
        >
          +{rest}
        </span>
      )}
    </span>
  )
}

/** The address when it is a web one; GitHub's answers are not trusted to be. */
export const webUrl = (url: string | null): string | undefined =>
  url !== null && /^https?:\/\//i.test(url) ? url : undefined

export function OpenOnGitHub({ url }: { url: string }): JSX.Element | null {
  const href = webUrl(url)
  if (!href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-pressable
      className={buttonVariants({ variant: 'ghost', size: 'sm' })}
    >
      Open on GitHub <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  )
}
