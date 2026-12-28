import { observer } from '@podium/client-graph/react'
import { asIssueId, machinePathsEqual } from '@podium/model/browser'
import type { GitBranchWire } from '@podium/protocol'
import { GitBranch, GitPullRequest } from 'lucide-react'
import type { JSX } from 'react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { IssueAge } from '@/features/issues/issue-page/IssueAge'
import { TaskReference } from './GitHubParts'
import { AnswerProblem, AnswerStrip, ListSkeleton, Notice } from './GitHubStates'
import { useProjectGitHub } from './github-access'

/** A repository can have thousands; the first screens of them answer most visits. */
const PAGE = 200

const BranchRow = observer(function BranchRow({ branch }: { branch: GitBranchWire }): JSX.Element {
  const { view, target, openTask } = useProjectGitHub()
  const task = view.taskOfBranch(branch)
  const pull = view.pullOfBranch(branch)
  const elsewhere =
    branch.worktreePath && !branch.current && !machinePathsEqual(branch.worktreePath, target.path)
      ? branch.worktreePath
      : null
  // Beside the project's own folder, only the rest of the path says anything.
  const inside = elsewhere?.startsWith(`${target.path}/`)
    ? elsewhere.slice(target.path.length + 1)
    : elsewhere
  const against = branch.upstream ?? 'its upstream'
  return (
    <li
      data-pgh-row={branch.name}
      className="pgh-branch"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return
        if (task) openTask(asIssueId(task.id))
        else if (pull) view.go('pulls', pull.number)
      }}
    >
      <GitBranch size={13} className="pgh-branch-icon" aria-hidden="true" />
      <span className="pgh-branch-name">
        <span className="pgh-mono" title={branch.name}>
          {branch.name}
        </span>
        {branch.current && <span className="pgh-tag">Checked out</span>}
      </span>
      <span className="pgh-branch-links">
        {pull && (
          <button
            type="button"
            data-pressable
            className="pgh-task"
            aria-label={`Open pull request ${pull.number}: ${pull.title}`}
            title={pull.title}
            onClick={() => view.go('pulls', pull.number)}
          >
            <GitPullRequest size={12} aria-hidden="true" />
            <span className="pgh-mono">#{pull.number}</span>
          </button>
        )}
        {task && <TaskReference id={task.id} opens />}
      </span>
      <span className="pgh-branch-sync">
        {branch.upstreamGone ? (
          <span className="pgh-gone" title={`${against} was deleted`}>
            upstream gone
          </span>
        ) : (
          <>
            {!!branch.ahead && (
              <span className="pgh-ahead" title={`${branch.ahead} ahead of ${against}`}>
                ↑{branch.ahead}
              </span>
            )}
            {!!branch.behind && (
              <span title={`${branch.behind} behind ${against}`}>↓{branch.behind}</span>
            )}
          </>
        )}
      </span>
      <span className="pgh-branch-commit">
        <span className="pgh-branch-subject" title={`${branch.subject} — ${branch.author}`}>
          {branch.subject}
        </span>
        {elsewhere && (
          <span className="pgh-mono pgh-branch-place" title={elsewhere} dir="rtl">
            <bdi>{inside}</bdi>
          </span>
        )}
      </span>
      <span className="pgh-branch-age">
        <IssueAge stamp={branch.committedAt} />
      </span>
    </li>
  )
})

export const BranchList = observer(function BranchList(): JSX.Element {
  const { view } = useProjectGitHub()
  const { branches } = view
  const [shown, setShown] = useState(PAGE)
  const { list, localRows, remoteRows, remoteCount, showRemote } = branches
  if (list.waiting) return <ListSkeleton />
  if (list.answer === undefined)
    return <AnswerProblem answer={list} machineName={view.machineName} what="the branches" />
  const typed = branches.query.trim()
  const total = localRows.length + remoteRows.length
  const remoteShown = Math.max(0, shown - localRows.length)
  const group = (label: string, rows: readonly GitBranchWire[]) =>
    rows.length > 0 && (
      <ul className="pgh-rows" aria-label={label}>
        {rows.map((branch) => (
          <BranchRow key={branch.name} branch={branch} />
        ))}
      </ul>
    )
  return (
    <>
      <AnswerStrip answer={list} machineName={view.machineName} />
      {localRows.length === 0 && (
        <Notice title={typed ? `No local branches match “${typed}”.` : 'No local branches yet.'} />
      )}
      {group('Local branches', localRows.slice(0, shown))}
      {remoteCount > 0 && (
        <button
          type="button"
          data-pressable
          className="pgh-remote-toggle"
          aria-expanded={showRemote}
          onClick={() => branches.toggleRemote()}
        >
          {showRemote ? 'Hide' : 'Show'} {remoteCount} remote{' '}
          {remoteCount === 1 ? 'branch' : 'branches'} without a local copy
        </button>
      )}
      {group('Remote branches', remoteRows.slice(0, remoteShown))}
      {total > shown && (
        <div className="pgh-list-end">
          <Button size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, total - shown)} more
          </Button>
        </div>
      )}
      {list.answer.more && total <= shown && (
        <div className="pgh-list-end">Only the {list.answer.rows.length} newest were read.</div>
      )}
    </>
  )
})
