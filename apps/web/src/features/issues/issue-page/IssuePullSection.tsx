/**
 * THE TASK'S PULL REQUEST WHILE IT IS OPEN: the checks that failed, the review comments, and what
 * can be done about them without leaving the task.
 *
 * "Send to agent" is a message to the task, so it reaches the agent that works on it, or starts
 * one. Auto-fix does the same for failing checks with nobody watching: the task's machine looks,
 * the server sends (`pull-auto-fix.ts` there). Neither merges anything.
 */
import { useRequestClient } from '@podium/client-core/react'
import type { IssuePullView } from '@podium/client-graph/issue-pull-view'
import {
  gitHubActionsJob,
  isFinished,
  PULL_AUTO_FIX_TRIES,
  parseGitHubItemUrl,
} from '@podium/model/browser'
import {
  type GitHubCheckWire,
  type GitHubCommentWire,
  type GitHubThreadWire,
  submitNow,
} from '@podium/protocol'
import { ChevronRight, RotateCw, X } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { Suspense, useId, useState } from 'react'
import { toast } from 'sonner'
import type { IssueViewModel } from '@/app/store'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { cn } from '@/lib/utils'
import { SectionHeading } from './chrome'
import { IssueAge } from './IssueAge'
import { issueObserver as observer } from './issue-observer'
import { isWebLink } from './open-github-item'

// The Markdown parser and sanitizer load with the first comment that is shown.
const GitHubMarkdown = lazy(() =>
  throughRestarts(() => import('@/features/github/GitHubMarkdown')).then((module) => ({
    default: module.GitHubMarkdown,
  })),
)

const COMMENTS_SHOWN = 3
const THREADS_SHOWN = 5
const CHECKS_SHOWN = 8

const failed = (error: unknown): void => {
  toast.error(error instanceof Error ? error.message : String(error))
}

export const IssuePullSection = observer(function IssuePullSection({
  issue,
  view,
}: {
  issue: IssueViewModel
  view: IssuePullView
}): JSX.Element {
  const number = parseGitHubItemUrl(view.url)?.number
  // A finished task has no agent to ask.
  const maySend = !isFinished(issue) && !issue.deletedAt
  return (
    <section className="mb-9" data-testid="issue-pull" aria-label="Pull request">
      <div className="flex items-start gap-2.5">
        <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
          <SectionHeading count={number ? `#${number}` : undefined}>Pull request</SectionHeading>
          {view.pull && (
            <p
              className="flex flex-wrap gap-x-2.5 text-[12px] text-text-dim"
              data-testid="issue-pull-summary"
            >
              <span className={cn(view.checksFailing && 'text-destructive')}>
                {view.checksText}
              </span>
              {view.reviewText && <span>{view.reviewText}</span>}
            </p>
          )}
        </div>
        {view.pull && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Read the pull request again"
            title="Read again"
            disabled={view.loading}
            onClick={() => view.refresh()}
          >
            <RotateCw size={12} aria-hidden="true" />
          </Button>
        )}
      </div>
      <Checks view={view} maySend={maySend} />
      <AutoFix issue={issue} view={view} open={maySend} />
      <Threads view={view} maySend={maySend} />
      <Comments view={view} maySend={maySend} />
    </section>
  )
})

const SendToAgent = observer(function SendToAgent({
  view,
  itemKey,
  send,
  title,
  about,
  children = 'Send to agent',
}: {
  view: IssuePullView
  itemKey: string
  send: () => Promise<void>
  title: string
  /** Which item, for a reader who hears only the button. */
  about: string
  children?: string
}): JSX.Element {
  const state = view.sendState(itemKey)
  return (
    <Button
      size="sm"
      variant="outline"
      className="flex-none"
      title={title}
      aria-label={state === 'sent' ? undefined : `${children}: ${about}`}
      disabled={state !== undefined}
      onClick={() => void send().then(() => toast.success('Sent to the task’s agent.'), failed)}
    >
      {state === 'sent' ? 'Sent' : state === 'sending' ? 'Sending…' : children}
    </Button>
  )
})

const More = ({
  hidden,
  what,
  onShow,
}: {
  hidden: number
  what: string
  onShow: () => void
}): JSX.Element | null =>
  hidden > 0 ? (
    <button
      type="button"
      data-pressable
      className="mt-1 rounded-sm py-1 text-[12px] text-text-dim hover:text-foreground"
      onClick={onShow}
    >
      Show {hidden} more {what}
    </button>
  ) : null

const FIX_TITLE = 'Asks the agent to find the cause, fix it and push'

const Checks = observer(function Checks({
  view,
  maySend,
}: {
  view: IssuePullView
  maySend: boolean
}): JSX.Element | null {
  const [all, setAll] = useState(false)
  const { failing } = view
  if (failing.length === 0) return null
  const shown = all ? failing : failing.slice(0, CHECKS_SHOWN)
  return (
    <div className="mt-2.5">
      <ul
        className="overflow-hidden rounded-[9px] border border-border/60"
        aria-label="Failing checks"
      >
        {shown.map((check, index) => (
          <Check
            // biome-ignore lint/suspicious/noArrayIndexKey: two checks may share a name.
            key={`${check.url ?? check.name}:${index}`}
            check={check}
            view={view}
            maySend={maySend}
          />
        ))}
      </ul>
      <div className="flex items-center gap-3">
        <More
          hidden={failing.length - shown.length}
          what="failing checks"
          onShow={() => setAll(true)}
        />
        {maySend && failing.length > 1 && (
          <div className="mt-2 ml-auto">
            <SendToAgent
              view={view}
              itemKey={view.checksKey(failing)}
              send={() => view.sendChecks(failing)}
              title={FIX_TITLE}
              about="every failing check"
            >
              {`Send all ${failing.length} to agent`}
            </SendToAgent>
          </div>
        )}
      </div>
    </div>
  )
})

const Check = observer(function Check({
  check,
  view,
  maySend,
}: {
  check: GitHubCheckWire
  view: IssuePullView
  maySend: boolean
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const logId = useId()
  const readable = gitHubActionsJob(check.url) !== undefined
  const log = view.logOf(check)
  const name = <span className="[overflow-wrap:anywhere]">{check.name}</span>
  return (
    <li className="border-border/50 border-b last:border-b-0" data-testid="issue-pull-check">
      <div className="flex items-center gap-2.5 py-1.5 pr-2 pl-3">
        <X size={13} className="flex-none text-destructive" role="img" aria-label="Failing" />
        <div className="min-w-0 flex-1 text-[13px]">
          {check.url && isWebLink(check.url) ? (
            <a
              href={check.url}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              {name}
            </a>
          ) : (
            name
          )}
        </div>
        {readable && (
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-controls={logId}
            aria-label={`Log: ${check.name}`}
            onClick={() => {
              if (!open) view.openLog(check)
              setOpen(!open)
            }}
          >
            <ChevronRight size={12} aria-hidden="true" className={cn(open && 'rotate-90')} />
            Log
          </Button>
        )}
        {maySend && (
          <SendToAgent
            view={view}
            itemKey={view.checksKey([check])}
            send={() => view.sendChecks([check])}
            title={FIX_TITLE}
            about={check.name}
          />
        )}
      </div>
      {open && (
        <div id={logId} className="border-border/50 border-t bg-engraved/45">
          {log?.answer ? (
            <pre
              className="max-h-80 overflow-auto px-3 py-2 font-mono text-[11px] leading-[1.55]"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area needs the keyboard.
              tabIndex={0}
            >
              {log.answer}
            </pre>
          ) : (
            <p className="px-3 py-2 text-[12px] text-text-dim">
              {log?.error ??
                (log?.answer === '' ? 'GitHub has no log for it.' : 'Reading the log…')}
            </p>
          )}
        </div>
      )}
    </li>
  )
})

/** Why auto-fix cannot be turned on here; undefined when it can. */
function autoFixProblem(issue: IssueViewModel, view: IssuePullView): string | undefined {
  if (!issue.machineId || !issue.worktreePath || !issue.branch)
    return 'It needs a task with its own branch on a machine.'
  const { pull } = view
  if (pull && (pull.fromFork || pull.headBranch !== issue.branch))
    return 'The pull request is not from this task’s branch.'
  return undefined
}

const AutoFix = observer(function AutoFix({
  issue,
  view,
  open,
}: {
  issue: IssueViewModel
  view: IssuePullView
  open: boolean
}): JSX.Element | null {
  const client = useRequestClient<Trpc>()
  const [saving, setSaving] = useState(false)
  const labelId = useId()
  const noteId = useId()
  const fix = issue.prAutoFix
  const on = Boolean(fix && !fix.stopped)
  if (!open && !on) return null
  const problem = autoFixProblem(issue, view)
  const change = (next: boolean): void => {
    setSaving(true)
    void submitNow(
      client,
      'issues.setPullAutoFix',
      { id: issue.id, on: next },
      { action: 'change auto-fix' },
    )
      .catch(failed)
      .finally(() => setSaving(false))
  }
  let note: string
  if (fix?.stopped === 'tries')
    note = `Stopped: the checks still failed after ${PULL_AUTO_FIX_TRIES} tries. Turn it on to try again.`
  else if (fix?.stopped === 'branch')
    note = 'Stopped: the pull request is not from this task’s branch.'
  else if (on && fix && fix.tries > 0)
    note = `Try ${fix.tries} of ${PULL_AUTO_FIX_TRIES} was sent to the agent.`
  else if (!on && problem) note = problem
  else
    note = `When checks fail, the agent gets the log, fixes the cause and pushes, at most ${PULL_AUTO_FIX_TRIES} times in a row. It never merges.`
  return (
    <div className="mt-3 flex items-start gap-3" data-testid="issue-pull-auto-fix">
      <Switch
        size="sm"
        className="mt-[3px]"
        aria-labelledby={labelId}
        aria-describedby={noteId}
        checked={on}
        disabled={saving || (!on && problem !== undefined)}
        onCheckedChange={change}
      />
      <div className="min-w-0">
        <p id={labelId} className="text-[13px]">
          Auto-fix failing checks
        </p>
        <p
          id={noteId}
          className={cn('text-[12px] text-text-dim', fix?.stopped && 'text-attention')}
        >
          {note}
        </p>
      </div>
    </div>
  )
})

function Prose({ text, truncated }: { text: string; truncated: boolean }): JSX.Element {
  return (
    <div className="mt-1 text-[13px] leading-[1.6] [overflow-wrap:anywhere]">
      <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
        <GitHubMarkdown text={text} />
      </Suspense>
      {truncated && <p className="text-[12px] text-text-dim">Cut here. The rest is on GitHub.</p>}
    </div>
  )
}

const REVIEWED: Record<NonNullable<GitHubCommentWire['review']>, string> = {
  approved: 'approved',
  'changes-requested': 'requested changes',
  commented: 'reviewed',
  dismissed: 'reviewed (dismissed)',
}

function Remark({
  comment,
  verb,
  action,
}: {
  comment: GitHubCommentWire
  verb?: string
  action?: ReactNode
}): JSX.Element {
  const age = <IssueAge stamp={comment.createdAt} />
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-[12px] text-text-dim">
          <span className="font-medium text-foreground">{comment.author ?? 'unknown'}</span>{' '}
          {verb && <>{verb} </>}
          {comment.url && isWebLink(comment.url) ? (
            <a
              href={comment.url}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              {age}
            </a>
          ) : (
            age
          )}
        </p>
        <Prose text={comment.body} truncated={comment.truncated} />
      </div>
      {action}
    </div>
  )
}

const Group = ({ title, children }: { title: string; children: ReactNode }): JSX.Element => (
  <div className="mt-5">
    <h4 className="font-medium text-[13px]">{title}</h4>
    {children}
  </div>
)
const ROW = 'border-border/50 border-t py-3 first:border-t-0'
const ANSWER_TITLE = 'Asks the agent to answer it with a change, or to say why not'

const Threads = observer(function Threads({
  view,
  maySend,
}: {
  view: IssuePullView
  maySend: boolean
}): JSX.Element | null {
  const [all, setAll] = useState(false)
  const { threads } = view
  const error = view.unfinished ? view.threadsRequest.error : null
  if (threads.length === 0)
    return error ? <p className="mt-4 text-[12px] text-text-dim">{error}</p> : null
  const shown = all ? threads : threads.slice(0, THREADS_SHOWN)
  return (
    <Group title="Unresolved review comments">
      <ul>
        {shown.map((thread) => (
          <li key={thread.id} className={ROW} data-testid="issue-pull-thread">
            <Thread thread={thread} view={view} maySend={maySend} />
          </li>
        ))}
      </ul>
      <More hidden={threads.length - shown.length} what="threads" onShow={() => setAll(true)} />
      {view.threadsRequest.answer?.more && (
        <p className="text-[12px] text-text-dim">There are more on GitHub.</p>
      )}
    </Group>
  )
})

const Thread = observer(function Thread({
  thread,
  view,
  maySend,
}: {
  thread: GitHubThreadWire
  view: IssuePullView
  maySend: boolean
}): JSX.Element {
  const where = `${thread.path}${thread.line ? `:${thread.line}` : ''}`
  return (
    <>
      <div className="mb-1.5 flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[12px] text-text-dim">
          <span className="font-mono [overflow-wrap:anywhere]">{where}</span>
          {thread.outdated && ' (outdated)'}
        </p>
        {maySend && (
          <SendToAgent
            view={view}
            itemKey={view.threadKey(thread)}
            send={() => view.sendThread(thread)}
            title={ANSWER_TITLE}
            about={`the comment on ${where}`}
          />
        )}
      </div>
      <div className="space-y-2.5">
        {thread.comments.map((comment, index) => (
          <Remark key={comment.url ?? index} comment={comment} />
        ))}
      </div>
    </>
  )
})

const Comments = observer(function Comments({
  view,
  maySend,
}: {
  view: IssuePullView
  maySend: boolean
}): JSX.Element | null {
  const [all, setAll] = useState(false)
  const { comments } = view
  if (comments.length === 0) return null
  const shown = all ? comments : comments.slice(0, COMMENTS_SHOWN)
  return (
    <Group title="Conversation">
      <ul>
        {shown.map((comment) => (
          <li key={view.commentKey(comment)} className={ROW} data-testid="issue-pull-comment">
            <Remark
              comment={comment}
              verb={comment.review ? REVIEWED[comment.review] : 'commented'}
              action={
                maySend && (
                  <SendToAgent
                    view={view}
                    itemKey={view.commentKey(comment)}
                    send={() => view.sendComment(comment)}
                    title={ANSWER_TITLE}
                    about={`the comment by ${comment.author ?? 'unknown'}`}
                  />
                )
              }
            />
          </li>
        ))}
      </ul>
      <More
        hidden={comments.length - shown.length}
        what="older comments"
        onShow={() => setAll(true)}
      />
    </Group>
  )
})
