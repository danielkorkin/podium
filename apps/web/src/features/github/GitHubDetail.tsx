import { taskFromGitHubIssue } from '@podium/client-graph/project-github-view'
import { observer } from '@podium/client-graph/react'
import { asIssueId } from '@podium/model/browser'
import type {
  GitHubCheckWire,
  GitHubCommentWire,
  GitHubIssueDetailWire,
  GitHubPullDetailWire,
} from '@podium/protocol'
import { ArrowLeft } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { IssueAge } from '@/features/issues/issue-page/IssueAge'
import { openNewTask } from '@/features/issues/open-new-task'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { Labels, OpenOnGitHub, TaskReference, webUrl } from './GitHubParts'
import { AnswerProblem, AnswerStrip, ItemSkeleton, Notice } from './GitHubStates'
import { useProjectGitHub } from './github-access'
import {
  CheckGlyph,
  checksText,
  IssueGlyph,
  issueStateLabel,
  PullGlyph,
  pullStateLabel,
  ReviewGlyph,
  reviewLabel,
} from './github-glyphs'

// The Markdown parser and sanitizer load with the first description that is read.
const GitHubMarkdown = lazy(() =>
  throughRestarts(() => import('./GitHubMarkdown')).then((module) => ({
    default: module.GitHubMarkdown,
  })),
)

function Prose({
  text,
  truncated,
  empty,
}: {
  text: string
  truncated: boolean
  empty: string
}): JSX.Element {
  if (!text.trim()) return <p className="pgh-dim">{empty}</p>
  return (
    <>
      <Suspense fallback={<p className="pgh-plain">{text}</p>}>
        <GitHubMarkdown text={text} />
      </Suspense>
      {truncated && <p className="pgh-dim">Cut here. The rest is on GitHub.</p>}
    </>
  )
}

function Section({
  title,
  count,
  children,
}: {
  title: string
  count?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <section className="pgh-section">
      <h4>
        {title}
        {count !== undefined && <span className="pgh-section-count">{count}</span>}
      </h4>
      {children}
    </section>
  )
}

const REVIEWED: Record<NonNullable<GitHubCommentWire['review']>, string> = {
  approved: 'approved',
  'changes-requested': 'requested changes',
  commented: 'reviewed',
  dismissed: 'reviewed (dismissed)',
}
function Conversation({
  comments,
  truncated,
}: {
  comments: readonly GitHubCommentWire[]
  truncated: boolean
}): JSX.Element | null {
  if (comments.length === 0) return null
  return (
    <Section title="Conversation" count={comments.length}>
      {truncated && <p className="pgh-dim">Older comments are on GitHub.</p>}
      <ol className="pgh-comments">
        {comments.map((comment, index) => {
          const href = webUrl(comment.url)
          const age = <IssueAge stamp={comment.createdAt} />
          return (
            <li key={comment.url ?? index}>
              <div className="pgh-comment-head">
                <span className="pgh-strong">{comment.author ?? 'unknown'}</span>{' '}
                {comment.review ? REVIEWED[comment.review] : 'commented'}
                <span aria-hidden="true">·</span>
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {age}
                  </a>
                ) : (
                  age
                )}
              </div>
              {comment.body.trim() !== '' && (
                <Prose text={comment.body} truncated={comment.truncated} empty="" />
              )}
            </li>
          )
        })}
      </ol>
    </Section>
  )
}

const CHECK_ORDER = ['failing', 'pending', 'passing', 'skipped'] as const
function CheckRow({ check }: { check: GitHubCheckWire }): JSX.Element {
  const href = webUrl(check.url)
  return (
    <li>
      <CheckGlyph state={check.state} />
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {check.name}
        </a>
      ) : (
        <span>{check.name}</span>
      )}
    </li>
  )
}
function Checks({ pull }: { pull: GitHubPullDetailWire }): JSX.Element | null {
  const [all, setAll] = useState(false)
  if (pull.checkRuns.length === 0) return null
  const runs = CHECK_ORDER.flatMap((state) => pull.checkRuns.filter((run) => run.state === state))
  // What needs a look stands open; what is fine is a count until asked for.
  const loud = runs.filter((run) => run.state === 'failing' || run.state === 'pending')
  const calm = runs.length - loud.length
  return (
    <Section title="Checks" count={checksText(pull.checks) || undefined}>
      <ul className="pgh-checks">
        {(all ? runs : loud).map((check, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two checks may share a name.
          <CheckRow key={`${check.name}:${index}`} check={check} />
        ))}
      </ul>
      {calm > 0 && (
        <button
          type="button"
          data-pressable
          className="pgh-more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? 'Show only what needs a look' : `Show ${calm} finished`}
        </button>
      )}
    </Section>
  )
}

const FILES_SHOWN = 12
function Files({
  pull,
  onOpen,
}: {
  pull: GitHubPullDetailWire
  onOpen: (path: string) => void
}): JSX.Element | null {
  const [all, setAll] = useState(false)
  if (pull.files.length === 0) return null
  const unlisted = pull.changedFiles - pull.files.length
  const files = all ? pull.files : pull.files.slice(0, FILES_SHOWN)
  return (
    <Section title="Files" count={pull.changedFiles}>
      <ul className="pgh-files">
        {files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              data-pressable
              title={file.path}
              onClick={() => onOpen(file.path)}
            >
              <span className="pgh-file-path" dir="rtl">
                <bdi>{file.path}</bdi>
              </span>
              <Counts additions={file.additions} deletions={file.deletions} />
            </button>
          </li>
        ))}
      </ul>
      {pull.files.length > FILES_SHOWN && (
        <button
          type="button"
          data-pressable
          className="pgh-more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? 'Show fewer' : `Show ${pull.files.length - FILES_SHOWN} more`}
        </button>
      )}
      {unlisted > 0 && (all || pull.files.length <= FILES_SHOWN) && (
        <p className="pgh-dim pgh-unlisted">
          and {unlisted} more, listed on{' '}
          <a href={webUrl(`${pull.url}/files`)} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        </p>
      )}
    </Section>
  )
}
function Counts({ additions, deletions }: { additions: number; deletions: number }): JSX.Element {
  return (
    <span className="pgh-counts">
      {additions > 0 && <span className="pgh-add">+{additions}</span>}
      {deletions > 0 && <span className="pgh-del">−{deletions}</span>}
    </span>
  )
}

function DetailFrame({
  actions,
  children,
}: {
  actions?: ReactNode
  children: ReactNode
}): JSX.Element {
  const { view } = useProjectGitHub()
  return (
    <div className="pgh-detail">
      <div className="pgh-detail-bar">
        <Button size="sm" variant="ghost" onClick={() => view.back()}>
          <ArrowLeft size={13} aria-hidden="true" /> Back
        </Button>
        <span className="pgh-detail-actions">{actions}</span>
      </div>
      <div className="pgh-detail-scroll">{children}</div>
    </div>
  )
}

/** The item's name: number, title, and one line of who and when. */
function DetailHead({
  number,
  title,
  children,
}: {
  number: number
  title: string
  children: ReactNode
}): JSX.Element {
  return (
    <header className="pgh-detail-head">
      <h3>
        {title} <span className="pgh-detail-number">#{number}</span>
      </h3>
      <div className="pgh-detail-meta">{children}</div>
    </header>
  )
}

const PullBody = observer(function PullBody({ pull }: { pull: GitHubPullDetailWire }): JSX.Element {
  const { view } = useProjectGitHub()
  const task = view.taskOfPull(pull)
  const review = reviewLabel(pull.review)
  return (
    <>
      <DetailHead number={pull.number} title={pull.title}>
        <span className="pgh-state">
          <PullGlyph state={pull.state} hidden />
          {pullStateLabel(pull.state)}
        </span>
        <span>
          <span className="pgh-strong">{pull.author ?? 'unknown'}</span>
          {pull.mergedAt ? ', merged ' : ', opened '}
          <IssueAge stamp={pull.mergedAt ?? pull.createdAt} />
        </span>
        <span
          className="pgh-mono pgh-branches"
          title={`${pull.headBranch} into ${pull.baseBranch}`}
        >
          {pull.headBranch} → {pull.baseBranch}
        </span>
        {review && (
          <span className="pgh-state">
            <ReviewGlyph review={pull.review} hidden />
            {review}
          </span>
        )}
        {pull.mergeable === 'conflicting' && (
          <span className="pgh-state pgh-tone-bad">Conflicts with {pull.baseBranch}</span>
        )}
        <Labels labels={pull.labels} />
      </DetailHead>
      {task && (
        <div className="pgh-linked">
          <TaskReference id={task.id} opens showTitle />
        </div>
      )}
      <div className="pgh-body">
        <Prose text={pull.body} truncated={pull.truncated} empty="No description." />
      </div>
      <Checks pull={pull} />
      <Files pull={pull} onOpen={(path) => view.openDiff(path)} />
      <Conversation comments={pull.comments} truncated={pull.commentsTruncated} />
    </>
  )
})

export const PullDetail = observer(function PullDetail(): JSX.Element {
  const { view } = useProjectGitHub()
  const { item, opened } = view.pulls
  const pull = item?.answer
  return (
    <DetailFrame
      actions={
        pull && (
          <>
            <OpenOnGitHub url={pull.url} />
            {pull.changedFiles > 0 && (
              <Button size="sm" variant="outline" onClick={() => view.openDiff()}>
                View changes
                <Counts additions={pull.additions} deletions={pull.deletions} />
              </Button>
            )}
          </>
        )
      }
    >
      {!item || item.waiting ? (
        <ItemSkeleton />
      ) : pull === undefined ? (
        <AnswerProblem answer={item} machineName={view.machineName} what="this pull request" />
      ) : pull === null ? (
        <Notice title={`GitHub has no pull request #${opened}.`} />
      ) : (
        <>
          <AnswerStrip answer={item} machineName={view.machineName} />
          <PullBody key={pull.number} pull={pull} />
        </>
      )}
    </DetailFrame>
  )
})

/** Start the task, or open the one already started from this issue. */
const IssueAction = observer(function IssueAction({
  issue,
}: {
  issue: GitHubIssueDetailWire
}): JSX.Element | null {
  const { view, target, openTask, close } = useProjectGitHub()
  const task = view.taskOfIssue(issue)
  const { repository } = view
  if (!repository) return null
  const create = (): void => {
    // The dialog replaces the sheet: one layer at a time.
    close()
    openNewTask({
      repoPath: target.path,
      ...(target.machineId === undefined ? {} : { machineId: target.machineId }),
      ...taskFromGitHubIssue(issue, repository),
    })
  }
  if (!task)
    return (
      <Button size="sm" onClick={create}>
        Create task
      </Button>
    )
  return (
    <>
      {task.finished && issue.state === 'open' && (
        <Button size="sm" variant="ghost" onClick={create}>
          Create another task
        </Button>
      )}
      <Button size="sm" onClick={() => openTask(asIssueId(task.id))}>
        Open task
      </Button>
    </>
  )
})

const IssueBody = observer(function IssueBody({
  issue,
}: {
  issue: GitHubIssueDetailWire
}): JSX.Element {
  const { view } = useProjectGitHub()
  const task = view.taskOfIssue(issue)
  return (
    <>
      <DetailHead number={issue.number} title={issue.title}>
        <span className="pgh-state">
          <IssueGlyph state={issue.state} hidden />
          {issueStateLabel(issue.state)}
        </span>
        <span>
          <span className="pgh-strong">{issue.author ?? 'unknown'}</span>, opened{' '}
          <IssueAge stamp={issue.createdAt} />
        </span>
        {issue.assignees.length > 0 && <span>Assigned to {issue.assignees.join(', ')}</span>}
        <Labels labels={issue.labels} />
      </DetailHead>
      {task && (
        <div className="pgh-linked">
          <TaskReference id={task.id} opens showTitle />
        </div>
      )}
      <div className="pgh-body">
        <Prose text={issue.body} truncated={issue.truncated} empty="No description." />
      </div>
      <Conversation comments={issue.comments} truncated={issue.commentsTruncated} />
    </>
  )
})

export const GitHubIssueDetail = observer(function GitHubIssueDetail(): JSX.Element {
  const { view } = useProjectGitHub()
  const { item, opened } = view.issues
  const issue = item?.answer
  return (
    <DetailFrame
      actions={
        issue && (
          <>
            <OpenOnGitHub url={issue.url} />
            <IssueAction issue={issue} />
          </>
        )
      }
    >
      {!item || item.waiting ? (
        <ItemSkeleton />
      ) : issue === undefined ? (
        <AnswerProblem answer={item} machineName={view.machineName} what="this issue" />
      ) : issue === null ? (
        <Notice title={`GitHub has no issue #${opened}.`}>
          <p>The number may belong to a pull request.</p>
        </Notice>
      ) : (
        <>
          <AnswerStrip answer={item} machineName={view.machineName} />
          <IssueBody issue={issue} />
        </>
      )}
    </DetailFrame>
  )
})
