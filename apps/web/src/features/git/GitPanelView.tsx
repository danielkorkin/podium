import { relativeTime } from '@podium/client-core/focus'
import { useCommands } from '@podium/client-core/react'
import { discardOf, isNew } from '@podium/client-graph/checkpoints-view'
import { GitView } from '@podium/client-graph/git-view'
import { observer } from '@podium/client-graph/react'
import {
  changeTotals,
  mergeUntracked,
  TaskChanges,
  type TaskComparison,
  type TaskFile,
} from '@podium/client-graph/task-changes'
import { type DecisionTask, TaskDecisionView } from '@podium/client-graph/task-decision'
import type { IssueGitState, MachineId } from '@podium/model/browser'
import { ChevronRight, GitBranch, Maximize2, RefreshCw } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { GitStamp } from '@/components/GitStamp'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Spinner } from '@/components/ui/spinner'
import { InlineError, LoadingState } from '@/components/ui/states'
import { useCheckoutSignal } from '@/lib/use-checkout-signal'
import { CheckpointsSection, RestoreDialog, RowAction } from './CheckpointsSection'
import { DiffSheet } from './DiffSheet'
import { FileHint, FileLetter } from './FileLetter'
import { entryBadge, entryStatus, entryTone, type LogEntry, type StatusEntry } from './git-panel'
import { TaskDecision } from './TaskDecision'
import { useCheckpointsView } from './use-checkpoints-view'

/** Badge tint per axis: staged reads live, unstaged ink, untracked muted —
 *  and a commit's own files stay dim, because inside a commit there is no axis
 *  left to report. */
function badgeClass(e: StatusEntry): string {
  const tone = entryTone(e)
  return tone === 'untracked' || tone === 'committed'
    ? 'text-text-dim'
    : tone === 'staged'
      ? 'text-live'
      : 'text-secondary-foreground'
}

/** One changed-file row — the same object in the working-tree list and under an
 *  unfolded commit, so a file reads the same way wherever the dock shows it. */
function FileRow({
  entry,
  onOpen,
  indent = false,
}: {
  entry: StatusEntry
  onOpen: () => void
  indent?: boolean
}): JSX.Element {
  return (
    <FileHint word={entryStatus(entry)} path={entry.path} from={entry.renamedFrom}>
      <button
        data-pressable
        type="button"
        onClick={onOpen}
        className={`group flex w-full cursor-pointer items-center gap-1.5 py-[3px] pr-3 text-left font-mono text-[11px] leading-[1.6] hover:bg-secondary/40 ${
          indent ? 'pl-[12px]' : 'pl-3'
        }`}
      >
        <FileLetter
          letter={entryBadge(entry)}
          word={entryStatus(entry)}
          className={`w-[2.5ch] flex-none font-semibold ${badgeClass(entry)}`}
        />
        <span className="min-w-0 flex-1 truncate text-secondary-foreground" dir="rtl">
          <bdi>{entry.path}</bdi>
        </span>
        {/* The row leads somewhere now, so it says so — on hover only, which keeps
          the resting list as dense as it was. */}
        <ChevronRight
          size={11}
          aria-hidden="true"
          className="flex-none text-text-faint opacity-0 transition-opacity group-hover:opacity-100"
        />
      </button>
    </FileHint>
  )
}

/** The checkout's issue, as the panel reads it: the shared issue's own fields. */
export interface GitPanelIssue extends Partial<DecisionTask> {
  readonly id?: string
  readonly branch?: string | null
  readonly gitState?: IssueGitState | null
  readonly displayRef?: string
  readonly parentBranch?: string | null
  /** Null once the task's own folder was removed. */
  readonly worktreePath?: string | null
  readonly landedAt?: string | null
}

const plural = (count: number, one: string): string =>
  `${count.toLocaleString()} ${one}${count === 1 ? '' : 's'}`

function SectionTitle({ children, count }: { children: ReactNode; count?: number | string }) {
  return (
    <h3 className="flex items-baseline gap-1.5 px-3 pt-2.5 pb-1 type-secondary font-semibold text-text-strong">
      {children}
      {count !== undefined && (
        <span className="font-mono type-micro font-normal text-text-dim">{count}</span>
      )}
    </h3>
  )
}

/** Why there is no comparison, or what to know about the one there is. */
function Line({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p className="px-3 type-micro leading-snug text-pretty text-muted-foreground">{children}</p>
  )
}

/** The part of a task's panel that leads: how much changed since its parent branch. */
const AllChanges = observer(function AllChanges({
  decision,
  changes,
  files,
  blocked,
  landedOn,
  onOpen,
}: {
  decision: TaskDecisionView | undefined
  changes: TaskChanges
  files: TaskFile[] | null
  /** Why this checkout cannot show the task's changes, known before asking git. */
  blocked: string | null
  landedOn: string | null
  onOpen: () => void
}): JSX.Element {
  const { comparison, request } = changes
  const answer = request.answer
  const working = decision?.working === true
  let body: ReactNode
  if (blocked !== null) body = <Line>{blocked}</Line>
  else if (request.error !== null)
    body = (
      <InlineError
        className="px-3"
        onRetry={() => void changes.refresh()}
        retrying={request.loading}
      >
        {request.error}
      </InlineError>
    )
  else if (!answer || (comparison && !files))
    body = <LoadingState inline label="Comparing…" className="px-3" />
  else if (answer.kind === 'no-parent')
    body = <Line>This task has no parent branch, so there is nothing to compare it with.</Line>
  else if (answer.kind === 'parent-missing')
    body = (
      <Line>
        The parent branch <Name>{answer.parent}</Name> is not in this repository, so there is
        nothing to compare with.
      </Line>
    )
  else if (answer.kind === 'no-common-commit')
    body = (
      <Line>
        This branch and <Name>{answer.parent}</Name> have no commit in common, so they cannot be
        compared.
      </Line>
    )
  else if (answer.kind === 'old-machine')
    body = (
      <Line>
        The machine with this checkout runs an older Podium. Update it to see all changes of the
        task together.
      </Line>
    )
  else {
    const totals = changeTotals(files ?? [])
    body = (
      <>
        <p className="flex flex-wrap items-baseline gap-x-2 px-3 type-secondary text-secondary-foreground">
          {totals.files === 0 ? (
            landedOn === null ? (
              <span>
                Nothing has changed since <Name>{answer.parent}</Name>.
              </span>
            ) : (
              <span>
                Already merged into <Name>{landedOn}</Name>. Nothing has changed here since.
              </span>
            )
          ) : (
            <>
              <span>
                {plural(totals.files, 'file')} changed since <Name>{answer.parent}</Name>
              </span>
              <span className="font-mono type-micro tabular-nums">
                <span className="diff-count-add">+{totals.added.toLocaleString()}</span>{' '}
                <span className="diff-count-del">−{totals.removed.toLocaleString()}</span>
              </span>
            </>
          )}
        </p>
        {totals.files > 0 && landedOn !== null && (
          <Line>
            Earlier work is already merged into <Name>{landedOn}</Name>. This is what is not.
          </Line>
        )}
        {totals.uncounted > 0 && (
          <Line>
            {totals.uncounted === 1
              ? '1 new or binary file is not in the line count.'
              : `${totals.uncounted} new or binary files are not in the line count.`}
          </Line>
        )}
        {answer.behind > 0 && (
          <Line>
            <Name>{answer.parent}</Name> has {plural(answer.behind, 'newer commit')} this task does
            not have.
          </Line>
        )}
        {working && <Line>An agent is still working, so this may still grow.</Line>}
        {totals.files > 0 && (
          <div className="px-3 pt-1">
            <Button variant="outline" size="sm" onClick={onOpen}>
              <Maximize2 aria-hidden="true" />
              Open all changes
            </Button>
          </div>
        )}
      </>
    )
  }
  return (
    <section
      className="flex flex-none flex-col gap-1.5 border-b border-border pb-3"
      data-testid="all-changes"
    >
      <div className="-mb-1.5">
        <SectionTitle>All changes in this task</SectionTitle>
      </div>
      {body}
    </section>
  )
})

function Name({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span className="font-mono [overflow-wrap:anywhere] text-secondary-foreground">{children}</span>
  )
}

/** A commit that unfolds to the files it touched [POD-1289]; a file opens in the viewer. */
const CommitRow = observer(function CommitRow({
  view,
  commit,
  mine,
  onRead,
}: {
  view: GitView
  commit: LogEntry
  /** Marked as this task's, in a list that mixes tasks. */
  mine: string | null
  onRead: (path: string) => void
}): JSX.Element {
  const open = view.openShas.has(commit.sha)
  const files = view.commitFiles[commit.sha]
  return (
    <li>
      {/* The whole line is the disclosure: a 7px twisty in a 300px dock is a
          target you aim at rather than click. */}
      <button
        data-pressable
        type="button"
        aria-expanded={open}
        title={`${commit.sha}\n${commit.author} — ${commit.date}\n${open ? 'Hide' : 'Show'} the files this commit changed`}
        onClick={() => view.toggleCommit(commit.sha)}
        className="group flex w-full cursor-pointer items-center gap-1.5 px-3 py-[3px] text-left font-mono text-[11px] leading-[1.6] hover:bg-secondary/40"
      >
        <ChevronRight
          size={11}
          aria-hidden="true"
          className={`flex-none text-text-faint transition-transform group-hover:text-muted-foreground ${
            open ? 'rotate-90' : ''
          }`}
        />
        <span className="flex-none text-text-dim">{commit.shortSha}</span>
        {mine !== null && (
          <span
            className="size-[6px] flex-none rounded-full"
            style={{ background: 'var(--live)' }}
            title={`Attributed to ${mine} [POD-98]`}
          />
        )}
        <span className="min-w-0 flex-1 truncate text-secondary-foreground">{commit.subject}</span>
        <span className="flex-none text-[11px] text-text-dim">
          {relativeTime(commit.date, view.now)}
        </span>
      </button>
      {open && (
        // A rule dropped from the twisty ties the files to the row that opened them.
        <div
          className="mb-1 ml-[17px] border-l border-border pl-px"
          data-testid={`commit-files-${commit.shortSha}`}
        >
          {files?.error ? (
            <div className="py-1 pl-3 text-[11px] text-destructive">{files.error}</div>
          ) : files?.entries ? (
            files.entries.length === 0 ? (
              <div className="py-1 pl-3 text-[11px] text-text-dim">
                No files — this commit changed nothing on this branch.
              </div>
            ) : (
              files.entries.map((e) => (
                <FileRow key={e.path} entry={e} indent onOpen={() => onRead(e.path)} />
              ))
            )
          ) : (
            <LoadingState inline label="Reading…" className="py-1 pl-3" />
          )}
        </div>
      )}
    </li>
  )
})

/**
 * The viewer on a whole task. What it compares with is held while it is open: a rebase or a merge
 * of the parent under the reader is announced, and taken over only when they ask.
 */
function AllChangesSheet({
  cwd,
  machineId,
  decision,
  taskId,
  comparison,
  files,
  branch,
  refreshing,
  landedOn,
  onRefresh,
  onClose,
}: {
  cwd: string
  machineId?: MachineId | undefined
  decision: TaskDecisionView | undefined
  taskId: string
  comparison: TaskComparison | null
  files: TaskFile[] | null
  branch: string | null
  refreshing: boolean
  landedOn: string | null
  onRefresh: () => void
  onClose: () => void
}): JSX.Element | null {
  const live =
    comparison && files ? { base: comparison.base, parent: comparison.parent, files } : null
  const [held, setHeld] = useState(live)
  if (live && (held === null || (live.base === held.base && live.files !== held.files)))
    setHeld(live)
  if (held === null) return null
  const moved = live !== null && live.base !== held.base
  const refresh = (): void => {
    if (live) setHeld(live)
    onRefresh()
  }
  return (
    <DiffSheet
      cwd={cwd}
      machineId={machineId}
      entries={held.files}
      branch={branch}
      task={{ id: taskId, base: held.base, parent: held.parent }}
      initialPath={held.files[0]?.path ?? ''}
      refreshing={refreshing}
      onRefresh={refresh}
      onClose={onClose}
      notice={
        moved && (
          <>
            <span>The task now starts from another commit of {held.parent}.</span>
            <Button variant="outline" size="xs" onClick={refresh}>
              Show the new comparison
            </Button>
          </>
        )
      }
      decision={decision && <TaskDecision view={decision} landedOn={landedOn} />}
    />
  )
}

/** Why this checkout cannot say what the task changed, before git is asked. */
function whyNotComparable(issue: GitPanelIssue, checkedOut: string | null): string | null {
  if (issue.branch && issue.worktreePath === null)
    return `This task's folder was removed, so its files are not here to compare. Its commits are on ${issue.branch}.`
  if (issue.gitState?.shared || (checkedOut !== null && checkedOut === issue.parentBranch))
    return 'This folder is shared with other work, so the changes of this task cannot be told apart. Its commits are marked in the history.'
  return null
}

/**
 * The right-dock Git tab [POD-114], keyed by cwd. For a task it leads with everything the task
 * changed since its parent branch (POD-223), then what is not committed, then the task's own
 * commits; the rest of the checkout's history is folded away. A checkout without a task shows
 * its working tree and its history.
 *
 * The dock is the INVENTORY, not the reading surface: a file, wherever it is listed, opens in
 * the diff sheet, read from the working tree, a commit, or the whole task.
 */
export const GitPanelView = observer(function GitPanelView({
  cwd,
  machineId,
  issue,
}: {
  cwd: string
  machineId?: MachineId
  issue?: GitPanelIssue | undefined
}): JSX.Element {
  const refreshSignal = useCheckoutSignal(machineId, cwd)
  const {
    status: gitStatus,
    log: gitLog,
    commitFiles: gitCommitFiles,
    diff: gitDiffFile,
    read: readFileScoped,
    commitOf,
    countCommits,
    mergeBase,
    sinceFiles,
    sinceLog,
  } = useCommands().files
  const view = useMemo(
    () =>
      new GitView(cwd, machineId, {
        refreshSignal,
        gitStatus,
        gitLog,
        gitCommitFiles,
        gitDiffFile,
        readFileScoped,
      }),
    [refreshSignal, cwd, machineId, gitStatus, gitLog, gitCommitFiles, gitDiffFile, readFileScoped],
  )
  useEffect(() => {
    view.open(true)
    return () => view.close()
  }, [view])

  const { status, log, error, now } = view
  const checkedOut = status?.header.branch ?? null
  const blocked = issue ? whyNotComparable(issue, checkedOut) : null
  const parent = issue?.parentBranch
  const changes = useMemo(
    () =>
      new TaskChanges({ root: cwd, ...(machineId === undefined ? {} : { machineId }) }, parent, {
        refreshSignal,
        commitOf,
        countCommits,
        mergeBase,
        sinceFiles,
        sinceLog,
      }),
    [
      cwd,
      machineId,
      parent,
      refreshSignal,
      commitOf,
      countCommits,
      mergeBase,
      sinceFiles,
      sinceLog,
    ],
  )
  // Only a task has a parent to compare with, and only once the checkout itself answered.
  const comparable = issue !== undefined && status !== null && blocked === null
  useEffect(() => {
    if (!comparable) return
    changes.open()
    return () => changes.close()
  }, [changes, comparable])

  const comparison = comparable ? changes.comparison : null
  const files = useMemo(
    () => (comparison && status ? mergeUntracked(comparison.files, status.entries) : null),
    [comparison, status],
  )
  const sessions = issue?.sessions
  const decision = useMemo(
    () => (sessions ? new TaskDecisionView({ sessions }) : undefined),
    [sessions],
  )
  const taskCommits = comparison?.commits ?? null
  const landedOn =
    issue && (issue.gitState?.merged || issue.landedAt) ? (issue.parentBranch ?? null) : null

  const changed = useCallback(() => {
    void view.refresh(true, true)
    if (comparable) void changes.refresh()
  }, [view, changes, comparable])
  const saved = useCheckpointsView(cwd, machineId, changed)
  const loading = view.inventory.loading || changes.request.loading
  const refresh = async (): Promise<void> => {
    await Promise.all([
      view.refresh(true),
      saved.refresh(),
      comparable ? changes.refresh() : undefined,
    ])
  }

  /**
   * What the diff sheet is open on; null while it is closed. A `commit` makes
   * the path a file INSIDE that commit rather than one in the working tree.
   */
  const [reading, setReading] = useState<
    { path: string; commit?: LogEntry } | { all: true } | null
  >(null)
  const readingFile = reading && !('all' in reading) ? reading : null
  const readingCommitFiles = readingFile?.commit
    ? (view.commitFiles[readingFile.commit.sha]?.entries ?? [])
    : []

  const attributed = new Set(issue?.gitState?.commits ?? [])
  const own = new Set(taskCommits?.map((commit) => commit.sha))
  const others = log?.filter((commit) => !own.has(commit.sha)) ?? null
  // Folded once the task's own commits have a list of their own above it.
  const [historyAsked, setHistoryAsked] = useState<boolean | null>(null)
  const foldable = taskCommits !== null
  const historyOpen = !foldable || (historyAsked ?? false)

  const header = status?.header
  const freed = issue !== undefined && Boolean(issue.branch) && issue.worktreePath === null

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="git-panel">
      {/* Checkout header — GitStamp grammar [POD-98] when the issue has probed
          state, plain branch line otherwise; upstream drift from the porcelain
          header either way. */}
      <div className="flex flex-none flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2">
        {issue?.gitState ? (
          <GitStamp issueBranch={issue.branch} git={issue.gitState} density="panel" />
        ) : (
          <span className="inline-flex flex-wrap items-center gap-1.5 font-mono text-[12.5px] leading-[1.35] text-secondary-foreground">
            <GitBranch size={13} aria-hidden="true" className="flex-none text-text-faint" />
            <span className="break-all font-semibold">
              {header?.branch ?? (freed ? issue?.branch : '…')}
            </span>
          </span>
        )}
        {header?.upstream && (
          <span
            className="font-mono text-[11px] leading-none text-text-dim"
            title={`upstream ${header.upstream}`}
          >
            {header.upstream}
            {header.ahead > 0 && ` ↑${header.ahead}`}
            {header.behind > 0 && ` ↓${header.behind}`}
          </span>
        )}
        <IconButton
          label="Refresh"
          size="xs"
          className="ml-auto flex-none text-muted-foreground"
          disabled={loading}
          onClick={() => void refresh()}
        >
          {loading ? <Spinner size={12} /> : <RefreshCw size={12} aria-hidden="true" />}
        </IconButton>
      </div>

      {/* A removed folder is not a failure, and the line below says it. */}
      {error && !freed && (
        <div className="border-b border-border px-3 py-2">
          <InlineError>{error}</InlineError>
        </div>
      )}

      {issue && (!error || freed) && (
        <AllChanges
          decision={decision}
          changes={changes}
          files={files}
          blocked={
            blocked === null || !freed || landedOn === null
              ? blocked
              : `Already merged into ${landedOn}. This task's folder was removed, so its files are not here to compare.`
          }
          landedOn={landedOn}
          onOpen={() => setReading({ all: true })}
        />
      )}

      {/* Working tree — the inventory. Reading happens in the sheet. */}
      {(status || !freed) && (
        <div className="flex-none border-b border-border">
          <SectionTitle count={status?.entries.length}>Not committed</SectionTitle>
          {status && status.entries.length === 0 && (
            <div className="px-3 pb-2.5 type-micro text-text-dim">Everything is committed.</div>
          )}
          <ul className="pb-1.5">
            {status?.entries.map((e) => (
              <li key={e.path} className="group/file flex items-center pr-2 hover:bg-secondary/40">
                <div className="min-w-0 flex-1">
                  <FileRow entry={e} onOpen={() => setReading({ path: e.path })} />
                </div>
                <RowAction
                  title={isNew(e) ? 'Delete this new file' : 'Discard changes'}
                  label={isNew(e) ? `Delete new file ${e.path}` : `Discard changes to ${e.path}`}
                  disabled={saved.busy}
                  onClick={() => saved.ask(discardOf(e))}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {taskCommits && (
        <div className="flex-none border-b border-border pb-1.5" data-testid="task-commits">
          <SectionTitle
            count={comparison?.moreCommits ? `${taskCommits.length}+` : taskCommits.length}
          >
            Commits in this task
          </SectionTitle>
          {taskCommits.length === 0 ? (
            <div className="px-3 pb-1 type-micro text-text-dim">None yet.</div>
          ) : (
            <ul>
              {taskCommits.map((commit) => (
                <CommitRow
                  key={commit.sha}
                  view={view}
                  commit={commit}
                  mine={null}
                  onRead={(path) => setReading({ path, commit })}
                />
              ))}
            </ul>
          )}
          {comparison?.moreCommits && (
            <Line>
              Only the newest {taskCommits.length} are listed. All changes covers them all.
            </Line>
          )}
        </div>
      )}

      {!freed && <CheckpointsSection view={saved} now={now} />}
      <RestoreDialog view={saved} />

      {/* The CHECKOUT's history, not the task's: folded when the task's commits are above. */}
      {(status || !freed) && (
        <div className="flex-none pb-2">
          {foldable ? (
            <button
              data-pressable
              type="button"
              aria-expanded={historyOpen}
              onClick={() => setHistoryAsked(!historyOpen)}
              className="group flex w-full cursor-pointer items-center gap-1.5 px-3 pt-2.5 pb-1 text-left type-secondary text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                size={12}
                aria-hidden="true"
                className={`flex-none text-text-faint transition-transform ${historyOpen ? 'rotate-90' : ''}`}
              />
              Earlier history of this folder
            </button>
          ) : (
            <>
              <SectionTitle>History</SectionTitle>
              <div className="px-3 pb-1.5 type-micro leading-snug text-text-dim">
                Recent commits in this folder
                {attributed.size > 0 && (
                  <>
                    {' · '}
                    <span
                      className="mb-[1px] inline-block size-[6px] rounded-full align-middle"
                      style={{ background: 'var(--live)' }}
                      aria-hidden="true"
                    />{' '}
                    = this task&rsquo;s
                  </>
                )}
              </div>
            </>
          )}
          {historyOpen && others?.length === 0 && (
            <div className="px-3 pb-2 type-micro text-text-dim">
              {foldable ? 'No earlier commits.' : 'No commits yet.'}
            </div>
          )}
          {historyOpen && (
            <ul>
              {others?.map((commit) => (
                <CommitRow
                  key={commit.sha}
                  view={view}
                  commit={commit}
                  mine={attributed.has(commit.sha) ? (issue?.displayRef ?? 'this task') : null}
                  onRead={(path) => setReading({ path, commit })}
                />
              ))}
            </ul>
          )}
        </div>
      )}

      {/* The sheet is fixed to the window, not to the dock — it opens from here
          because this is where the file lists and their probes live, and it
          closes back onto the same list. The working-tree sheet is dropped the
          moment the tree has nothing to show, so a refresh that lands clean
          cannot leave an empty reader open over the shell. */}
      {reading && 'all' in reading && issue ? (
        <AllChangesSheet
          cwd={cwd}
          machineId={machineId}
          decision={decision}
          taskId={issue.id ?? cwd}
          comparison={comparison}
          files={files}
          branch={header?.branch ?? issue.branch ?? null}
          refreshing={loading}
          landedOn={landedOn}
          onRefresh={() => void refresh()}
          onClose={() => setReading(null)}
        />
      ) : readingFile?.commit && readingCommitFiles.length > 0 ? (
        // A commit's diff comes out of history, so nothing about it can go
        // stale: no re-probe, and the sheet stays valid while the working tree
        // moves underneath it.
        <DiffSheet
          cwd={cwd}
          machineId={machineId}
          entries={readingCommitFiles}
          commit={{
            sha: readingFile.commit.sha,
            shortSha: readingFile.commit.shortSha,
            subject: readingFile.commit.subject,
          }}
          initialPath={readingFile.path}
          refreshing={false}
          onRefresh={() => {}}
          onClose={() => setReading(null)}
        />
      ) : readingFile && !readingFile.commit && status && status.entries.length > 0 ? (
        <DiffSheet
          cwd={cwd}
          machineId={machineId}
          entries={status.entries}
          branch={header?.branch ?? issue?.branch ?? null}
          initialPath={readingFile.path}
          refreshing={loading}
          onRefresh={() => void refresh()}
          onClose={() => setReading(null)}
        />
      ) : null}
    </div>
  )
})
