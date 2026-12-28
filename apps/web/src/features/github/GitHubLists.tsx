import type {
  GitHubItemsView,
  GitHubList,
  MachineAnswer,
} from '@podium/client-graph/project-github-view'
import { observer } from '@podium/client-graph/react'
import type { GitHubIssueSummaryWire, GitHubPullSummaryWire } from '@podium/protocol'
import type { JSX, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { IssueAge } from '@/features/issues/issue-page/IssueAge'
import { Labels, TaskReference } from './GitHubParts'
import { AnswerProblem, AnswerStrip, ListSkeleton, Notice } from './GitHubStates'
import { useProjectGitHub } from './github-access'
import { ChecksGlyph, IssueGlyph, PullGlyph, ReviewGlyph } from './github-glyphs'

/** One list pane: its rows, or why there are none, and the way to ask GitHub for more. */
const ItemList = observer(function ItemList<
  Row extends { readonly number: number },
  Filter extends string,
>({
  items,
  what,
  row,
}: {
  items: Pick<
    GitHubItemsView<never, unknown, Filter>,
    'filter' | 'query' | 'searched' | 'search' | 'setQuery'
  > & {
    readonly list: MachineAnswer<GitHubList<Row>> | undefined
    readonly rows: readonly Row[] | undefined
  }
  /** "pull requests" or "issues". */
  what: string
  row: (row: Row) => ReactNode
}): JSX.Element {
  const { view } = useProjectGitHub()
  const { list, rows, filter, searched } = items
  const typed = items.query.trim()
  if (!list || list.waiting) return <ListSkeleton />
  if (rows === undefined)
    return <AnswerProblem answer={list} machineName={view.machineName} what={`the ${what}`} />
  const askGitHub = typed !== '' && typed !== searched && (
    <Button size="sm" variant="outline" onClick={() => items.search()}>
      Search GitHub for “{typed.length > 40 ? `${typed.slice(0, 40)}…` : typed}”
    </Button>
  )
  return (
    <>
      <AnswerStrip answer={list} machineName={view.machineName} />
      {rows.length === 0 ? (
        <Notice
          title={
            searched
              ? `No ${filter} ${what} on GitHub match “${searched}”.`
              : typed
                ? `No loaded ${what} match “${typed}”.`
                : `No ${filter} ${what}.`
          }
          actions={
            askGitHub ||
            (searched && (
              <Button size="sm" variant="outline" onClick={() => items.setQuery('')}>
                Clear search
              </Button>
            ))
          }
        />
      ) : (
        <>
          <ul className="pgh-rows">{rows.map(row)}</ul>
          {(askGitHub || list.answer?.more) && (
            <div className="pgh-list-end">
              {askGitHub ||
                (searched
                  ? 'Only the first matches are shown. Narrow the search to find others.'
                  : 'Only the newest are shown. Search to find others.')}
              {list.answer?.more && view.repository && (
                <a
                  href={`${view.repository.url}/${view.tab === 'pulls' ? 'pulls' : 'issues'}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open the list on GitHub
                </a>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
}) as <Row extends { readonly number: number }, Filter extends string>(props: {
  items: Pick<
    GitHubItemsView<never, unknown, Filter>,
    'filter' | 'query' | 'searched' | 'search' | 'setQuery'
  > & {
    readonly list: MachineAnswer<GitHubList<Row>> | undefined
    readonly rows: readonly Row[] | undefined
  }
  what: string
  row: (row: Row) => ReactNode
}) => JSX.Element

function RowShell({
  number,
  title,
  opened,
  onOpen,
  glyph,
  marks,
  children,
}: {
  number: number
  title: string
  opened: boolean
  onOpen: () => void
  glyph: ReactNode
  marks?: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <li>
      <button
        type="button"
        data-pressable
        data-pgh-row={number}
        className="pgh-row"
        aria-current={opened || undefined}
        onClick={onOpen}
      >
        {glyph}
        <span className="pgh-row-title" title={title}>
          {title}
        </span>
        <span className="pgh-row-marks">{marks}</span>
        <span className="pgh-row-meta">
          <span className="pgh-mono">#{number}</span>
          {children}
        </span>
      </button>
    </li>
  )
}

const PullRow = observer(function PullRow({ pull }: { pull: GitHubPullSummaryWire }): JSX.Element {
  const { view } = useProjectGitHub()
  const task = view.taskOfPull(pull)
  return (
    <RowShell
      number={pull.number}
      title={pull.title}
      opened={view.pulls.opened === pull.number}
      onOpen={() => view.pulls.open(pull.number)}
      glyph={<PullGlyph state={pull.state} />}
      marks={
        <>
          <ReviewGlyph review={pull.review} />
          <ChecksGlyph checks={pull.checks} />
        </>
      }
    >
      <span className="pgh-row-author">{pull.author ?? 'unknown'}</span>
      <span className="pgh-row-age">
        <IssueAge stamp={pull.updatedAt} />
      </span>
      <span className="pgh-mono pgh-row-branch" title={pull.headBranch}>
        {pull.headBranch}
      </span>
      {task && <TaskReference id={task.id} />}
    </RowShell>
  )
})

const GitHubIssueRow = observer(function GitHubIssueRow({
  issue,
}: {
  issue: GitHubIssueSummaryWire
}): JSX.Element {
  const { view } = useProjectGitHub()
  const task = view.taskOfIssue(issue)
  return (
    <RowShell
      number={issue.number}
      title={issue.title}
      opened={view.issues.opened === issue.number}
      onOpen={() => view.issues.open(issue.number)}
      glyph={<IssueGlyph state={issue.state} />}
      marks={task && <TaskReference id={task.id} />}
    >
      <span className="pgh-row-author">{issue.author ?? 'unknown'}</span>
      <span className="pgh-row-age">
        <IssueAge stamp={issue.updatedAt} />
      </span>
      <Labels labels={issue.labels} max={3} />
    </RowShell>
  )
})

export const PullList = observer(function PullList(): JSX.Element {
  const { view } = useProjectGitHub()
  return (
    <ItemList
      items={view.pulls}
      what="pull requests"
      row={(pull: GitHubPullSummaryWire) => <PullRow key={pull.number} pull={pull} />}
    />
  )
})
export const GitHubIssueList = observer(function GitHubIssueList(): JSX.Element {
  const { view } = useProjectGitHub()
  return (
    <ItemList
      items={view.issues}
      what="issues"
      row={(issue: GitHubIssueSummaryWire) => <GitHubIssueRow key={issue.number} issue={issue} />}
    />
  )
})
