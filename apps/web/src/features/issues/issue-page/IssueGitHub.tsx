/**
 * THE TASK ON GITHUB: its pull request, and the GitHub issue it was made from.
 *
 * The pull request's state is read from GitHub once when the page opens and again on focus. It is
 * only shown: a merged pull request moves no stage and lands nothing. Whatever stops the reading
 * (an offline machine, `gh` signed out) leaves the plain link.
 *
 * A task with a branch and no pull request offers to create one. That is the `issue.pr` machine
 * command, whose progress and result the page's command strip shows.
 */
import { randomUUID } from '@podium/client-core/id'
import { askMachine } from '@podium/client-core/machine-queries'
import { useRequestClient } from '@podium/client-core/react'
import { IssuePullView } from '@podium/client-graph/issue-pull-view'
import {
  type GitHubRepositoryRef,
  githubRepositoryFromOrigin,
  isFinished,
  parseGitHubItemUrl,
} from '@podium/model/browser'
import { submitNow } from '@podium/protocol'
import {
  CircleDot,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  type LucideIcon,
} from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { issueCheckout, type ProjectCheckout } from '@/lib/project-github'
import { cn } from '@/lib/utils'
import { issueObserver as observer } from './issue-observer'
import { isWebLink, openGitHubItem } from './open-github-item'
import { PropertyRow, TriggerButton } from './property-chrome'

const PR_KIND = 'issue.pr'

const PULL_STATE = {
  open: { label: 'Open', icon: GitPullRequest, tone: 'text-success' },
  draft: { label: 'Draft', icon: GitPullRequestDraft, tone: 'text-text-faint' },
  merged: { label: 'Merged', icon: GitMerge, tone: 'text-info' },
  closed: { label: 'Closed', icon: GitPullRequestClosed, tone: 'text-text-faint' },
} as const satisfies Record<string, { label: string; icon: LucideIcon; tone: string }>

export const IssueGitHub = observer(function IssueGitHub({
  issue,
  busy,
}: {
  issue: IssueViewModel
  busy: boolean
}): JSX.Element {
  const pool = useWorklistPool()
  const checkout = pool ? issueCheckout(pool, issue) : undefined
  const repository = githubRepositoryFromOrigin(checkout?.origin)
  const branch = issue.branch
  const mayCreate =
    Boolean(issue.worktreePath && issue.machineId) &&
    branch !== issue.parentBranch &&
    !issue.landedAt &&
    !issue.deletedAt &&
    !isFinished(issue)
  return (
    <>
      {issue.prUrl ? (
        <PullRequestRow url={issue.prUrl} checkout={checkout} />
      ) : (
        repository &&
        branch &&
        mayCreate && (
          <CreatePullRequest issue={issue} branch={branch} repository={repository} busy={busy} />
        )
      )}
      {issue.githubIssueUrl && <GitHubIssueRow url={issue.githubIssueUrl} checkout={checkout} />}
    </>
  )
})

const PullRequestRow = observer(function PullRequestRow({
  url,
  checkout,
}: {
  url: string
  checkout: ProjectCheckout | undefined
}): JSX.Element {
  const client = useRequestClient<Trpc>()
  const machineId = checkout?.machineId
  // `gh` answers only for a GitHub project, so nothing else is asked about.
  const cwd = githubRepositoryFromOrigin(checkout?.origin) ? checkout?.path : undefined
  const view = useMemo(
    () =>
      new IssuePullView(url, {
        read: async (number) => {
          if (!machineId || !cwd) throw new Error('No machine can read this pull request.')
          const { MACHINE_QUERY_KINDS } = await import('@podium/protocol')
          return await askMachine(client, MACHINE_QUERY_KINDS.githubPull, machineId, {
            cwd,
            number,
          })
        },
      }),
    [url, machineId, cwd, client],
  )
  useEffect(() => {
    if (machineId && cwd) view.open()
    return () => view.close()
  }, [view, machineId, cwd])

  const item = parseGitHubItemUrl(url)
  const state = view.state ? PULL_STATE[view.state] : undefined
  const Icon = state?.icon ?? GitPullRequest
  return (
    <>
      <GitHubLinkRow
        label="Pull request"
        external="Open pull request on GitHub"
        testId="issue-pull-request"
        url={url}
        checkout={checkout}
        icon={<Icon size={13} aria-hidden="true" className={cn('flex-none', state?.tone)} />}
      >
        {item ? <span className="font-mono text-[12px]">#{item.number}</span> : 'Pull request'}
        {state && <span>{state.label}</span>}
      </GitHubLinkRow>
      {(view.checksText || view.reviewText) && (
        // The rail's value column: a 72px label and a 12px gap.
        <p
          className="flex flex-wrap gap-x-2 pb-1 pl-[84px] text-[12px] text-text-dim"
          data-testid="issue-pull-request-summary"
        >
          {view.checksText && (
            <span className={cn(view.checksFailing && 'text-destructive')}>{view.checksText}</span>
          )}
          {view.reviewText && <span>{view.reviewText}</span>}
        </p>
      )}
    </>
  )
})

const GitHubIssueRow = observer(function GitHubIssueRow({
  url,
  checkout,
}: {
  url: string
  checkout: ProjectCheckout | undefined
}): JSX.Element {
  const item = parseGitHubItemUrl(url)
  const text = item ? `${item.nameWithOwner}#${item.number}` : 'GitHub issue'
  return (
    <GitHubLinkRow
      label="GitHub issue"
      external="Open issue on GitHub"
      testId="issue-github-issue"
      url={url}
      checkout={checkout}
      icon={<CircleDot size={13} aria-hidden="true" className="flex-none text-text-faint" />}
    >
      {item ? (
        // A long repository name gives way; the number always shows.
        <span className="flex min-w-0 font-mono text-[12px]" title={text}>
          <span className="truncate">{item.nameWithOwner}</span>
          <span>#{item.number}</span>
        </span>
      ) : (
        text
      )}
    </GitHubLinkRow>
  )
})

/** One row that opens the item in the project's sheet, with its page on GitHub beside it. */
function GitHubLinkRow({
  label,
  external,
  testId,
  url,
  checkout,
  icon,
  children,
}: {
  label: string
  /** The accessible name of the control that opens GitHub. */
  external: string
  testId: string
  url: string
  checkout: ProjectCheckout | undefined
  icon: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <PropertyRow label={label}>
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <TriggerButton testId={testId} onClick={() => openGitHubItem(checkout, url)}>
            {icon}
            {children}
          </TriggerButton>
        </div>
        {isWebLink(url) && (
          <a
            data-pressable
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={external}
            title={external}
            className="flex size-7 flex-none items-center justify-center rounded-md text-text-faint hover:bg-accent hover:text-foreground"
          >
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
      </div>
    </PropertyRow>
  )
}

const CreatePullRequest = observer(function CreatePullRequest({
  issue,
  branch,
  repository,
  busy,
}: {
  issue: IssueViewModel
  branch: string
  repository: GitHubRepositoryRef
  busy: boolean
}): JSX.Element {
  const pool = useWorklistPool()
  const client = useRequestClient<Trpc>()
  const [asking, setAsking] = useState(false)
  const last = pool?.issueObject(issue.id).commandStatus(PR_KIND)
  const needsPush = last?.status === 'failed' && last.error?.code === 'not-pushed'
  const create = (push: boolean): void => {
    setAsking(true)
    void submitNow(
      client,
      'effects.create',
      {
        id: `eff_${randomUUID()}`,
        kind: PR_KIND,
        target: { kind: 'issue', id: issue.id },
        input: push ? { push: true } : {},
      },
      { action: 'create the pull request' },
    )
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setAsking(false))
  }
  const plain = (
    <Choice
      key="plain"
      label="Create pull request"
      note="Uses the branch as it is on GitHub now."
      onClick={() => create(false)}
    />
  )
  const pushing = (
    <Choice
      key="push"
      label="Push branch and create pull request"
      note={
        <>
          Pushes <span className="font-mono">{branch}</span> to{' '}
          <span className="font-mono">{repository.nameWithOwner}</span> first.
        </>
      }
      onClick={() => create(true)}
    />
  )
  return (
    <PropertyRow label="Pull request">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <TriggerButton
              disabled={busy || asking || last?.inFlight === true}
              testId="create-pull-request"
              aria-label={needsPush ? 'Push and create pull request' : 'Create pull request'}
            >
              <GitPullRequest size={13} aria-hidden="true" className="flex-none text-text-faint" />
              <span className="truncate text-muted-foreground">
                {needsPush ? 'Push and create…' : 'Create…'}
              </span>
            </TriggerButton>
          }
        />
        <DropdownMenuContent align="end" className="w-[300px]">
          {/* GitHub said the branch is not there: pushing it is what is left to do. */}
          {needsPush ? [pushing, plain] : [plain, pushing]}
        </DropdownMenuContent>
      </DropdownMenu>
    </PropertyRow>
  )
})

function Choice({
  label,
  note,
  onClick,
}: {
  label: string
  note: ReactNode
  onClick: () => void
}): JSX.Element {
  return (
    <DropdownMenuItem onClick={onClick} className="h-auto flex-col items-start gap-0.5 py-1.5">
      <span>{label}</span>
      <span className="whitespace-normal break-words text-[12px] text-text-dim">{note}</span>
    </DropdownMenuItem>
  )
}
