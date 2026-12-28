import type { GitHubGate, MachineAnswer } from '@podium/client-graph/project-github-view'
import { observer } from '@podium/client-graph/react'
import { ExternalLink } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'

const SIGN_IN = 'gh auth login'

function CopyCommand(): JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <span className="pgh-command">
      <code>{SIGN_IN}</code>
      <Button
        size="xs"
        variant="ghost"
        onClick={() =>
          void navigator.clipboard?.writeText(SIGN_IN).then(
            () => setCopied(true),
            // The command stays selectable, so a refused copy loses nothing.
            () => {},
          )
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </span>
  )
}

/** A quiet sentence in the middle of a pane, with its ways out. */
export function Notice({
  title,
  children,
  actions,
  alert = false,
}: {
  title: string
  children?: ReactNode
  actions?: ReactNode
  alert?: boolean
}): JSX.Element {
  return (
    <div className="pgh-notice" role={alert ? 'alert' : 'status'}>
      <p className="pgh-notice-title">{title}</p>
      {children && <div className="pgh-notice-text">{children}</div>}
      {actions && <div className="pgh-notice-actions">{actions}</div>}
    </div>
  )
}

const GATE: Record<GitHubGate, (machine: string) => { title: string; text: string }> = {
  missing: (machine) => ({
    title: 'GitHub CLI is not installed',
    text: `Podium reads GitHub through gh on ${machine}. Install it there, then check again.`,
  }),
  'logged-out': (machine) => ({
    title: 'Sign in to GitHub CLI',
    text: `Run this on ${machine}, then check again. Podium uses that sign-in and never stores your token.`,
  }),
  'no-repository': (machine) => ({
    title: 'No GitHub repository found',
    text: `gh on ${machine} could not find this checkout’s repository on GitHub. Check its remotes, then check again.`,
  }),
}

/** What stands where an answer would be: why it is missing, and what to do about it. */
export const AnswerProblem = observer(function AnswerProblem({
  answer,
  machineName,
  what,
}: {
  answer: MachineAnswer<unknown>
  machineName: string
  /** What could not be read, as in "Could not read the pull requests". */
  what: string
}): JSX.Element | null {
  const { gate, error, loading } = answer
  const again = (label: string) => (
    <Button size="sm" variant="outline" disabled={loading} onClick={() => void answer.ask()}>
      {loading ? 'Checking…' : label}
    </Button>
  )
  if (gate !== null && error === null) {
    const { title, text } = GATE[gate](machineName)
    return (
      <Notice
        title={title}
        actions={
          <>
            {gate === 'missing' && (
              <a
                href="https://cli.github.com"
                target="_blank"
                rel="noopener noreferrer"
                data-pressable
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Install GitHub CLI <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            )}
            {again('Check again')}
          </>
        }
      >
        <p>{text}</p>
        {gate === 'logged-out' && <CopyCommand />}
      </Notice>
    )
  }
  if (error !== null)
    return (
      <Notice alert title={`Could not read ${what}`} actions={again('Try again')}>
        <p>{error}</p>
      </Notice>
    )
  return null
})

/** The same trouble as one line, above rows that are still worth reading. */
export const AnswerStrip = observer(function AnswerStrip({
  answer,
  machineName,
}: {
  answer: MachineAnswer<unknown>
  machineName: string
}): JSX.Element | null {
  const { gate, error, loading } = answer
  const text =
    error ??
    (gate === 'missing'
      ? `GitHub CLI is no longer installed on ${machineName}.`
      : gate === 'logged-out'
        ? `GitHub CLI is signed out on ${machineName}. Run ${SIGN_IN} there.`
        : gate === 'no-repository'
          ? 'gh no longer finds this checkout’s repository on GitHub.'
          : null)
  if (text === null) return null
  return (
    <div className="pgh-strip" role="alert">
      <span>{text} Showing what was read before.</span>
      <Button size="xs" variant="ghost" disabled={loading} onClick={() => void answer.ask()}>
        {loading ? 'Checking…' : 'Try again'}
      </Button>
    </div>
  )
})

const LIST_WIDTHS = [58, 42, 66, 35, 51, 61, 39]
/** Waiting is drawn as the rows that are coming, and it stays still. */
export function ListSkeleton(): JSX.Element {
  return (
    <div className="pgh-skeleton" role="status" aria-label="Loading">
      {LIST_WIDTHS.map((width) => (
        <span key={width} className="pgh-skeleton-row" aria-hidden="true">
          <i style={{ width: `${width}%` }} />
          <i style={{ width: `${Math.round(width / 2)}%` }} />
        </span>
      ))}
    </div>
  )
}
export function ItemSkeleton(): JSX.Element {
  return (
    <div className="pgh-skeleton pgh-skeleton-item" role="status" aria-label="Loading">
      {[46, 28, 88, 93, 71, 84, 40].map((width) => (
        <i key={width} style={{ width: `${width}%` }} aria-hidden="true" />
      ))}
    </div>
  )
}
