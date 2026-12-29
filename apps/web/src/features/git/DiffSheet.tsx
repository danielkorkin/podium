import { useCommands } from '@podium/client-core/react'
import { DIFF_SHEET_WRAP_KEY } from '@podium/client-core/ui-state'
import { observer } from '@podium/client-graph/react'
import { changeTotals, type TaskFile } from '@podium/client-graph/task-changes'
import type { MachineId } from '@podium/model'
import {
  Check,
  ChevronDown,
  ChevronUp,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  WrapText,
} from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppSheet } from '@/app/AppSheet'
import type { Trpc } from '@/app/trpc'
import { Checkbox } from '@/components/ui/checkbox'
import { Hint } from '@/components/ui/hint'
import { IconButton } from '@/components/ui/icon-button'
import { Spinner } from '@/components/ui/spinner'
import { useCheckoutSignal } from '@/lib/use-checkout-signal'
import { usePersistedUiState } from '@/lib/use-persisted-ui-state'
import { DiffLines } from './DiffLines'
import { splitPath } from './diff-model'
import { DiffView } from './diff-view'
import { FileHint, FileLetter } from './FileLetter'
import { entryBadge, entryStatus, entryTone, type StatusEntry } from './git-panel'
import { stillViewed, useViewedMarks } from './viewed-marks'

const BINARY_FILE = 'A binary file — there are no text lines to diff.'

/**
 * THE DIFF SHEET — reading the working tree at reading size.
 *
 * The dock's Git tab unfolded a file's diff INSIDE the dock: a 300px column
 * showing 40 columns of code in 10.5px type, in a `max-h-72` box, one file at a
 * time, with the list scrolling away as it opened. That is a place to see THAT
 * a file changed; it is not a place to read WHAT changed. So the dock keeps the
 * inventory — which files, on which axis — and reading moves to the sheet tier
 * the shell already owns for utilities you visit and leave (POD-365): a click
 * on a file opens the whole diff over the live shell, and Esc puts it back.
 *
 * WHAT THE SHEET ADDS BEYOND ROOM. Three things, all of them things the dock
 * could not afford:
 *  - A rail of every changed file, so moving between files is one click (or
 *    j/k) and never a close-and-reopen. Only the file being read is fetched —
 *    visited files stay cached, so going back has nothing to wait for — and a
 *    rail row shows its +/− counts once that file has been read.
 *  - Line numbers on both sides, from git's own hunk headers — the diff says
 *    WHERE, not just what.
 *  - Sticky hunk headers, so the enclosing function stays on screen while its
 *    body scrolls past.
 *
 * COLOR IS THE ROW, NOT THE TEXT. The dock coloured whole lines live-blue and
 * red; over 400 lines that reads as two coloured smears you have to decode
 * character by character. Here the tint carries the sign — the row's ground,
 * its number and its marker — and the code itself stays in ordinary ink, which
 * is the thing you are actually reading. Blue for added and red for removed is
 * the shell's own vocabulary (this theme has no green: POD-166 R10).
 */
export function DiffSheet({
  cwd,
  machineId,
  entries,
  branch,
  commit,
  task,
  notice,
  decision,
  initialPath,
  onClose,
  onRefresh,
  refreshing,
  sources,
}: {
  cwd: string
  machineId?: MachineId
  /** The working-tree inventory, in the dock's own order. */
  entries: TaskFile[]
  branch?: string | null
  /**
   * The COMMIT these entries belong to [POD-1289], when the sheet was opened
   * from an unfolded log row instead of from the working tree. It answers both
   * halves of the difference: each file's diff is read out of this commit
   * rather than out of the worktree (where a landed change reads as no change
   * at all), and the title names the commit rather than the branch. History is
   * immutable, so the re-probe control stands down with it.
   */
  commit?: { sha: string; shortSha: string; subject: string } | undefined
  /**
   * The TASK these entries belong to (POD-223): the working tree against `base`, the commit
   * the task shares with `parent`. Files can then be marked viewed, under the task's `id`.
   */
  task?: { id: string; base: string; parent: string } | undefined
  /** One thing to know about the whole set, above the files. */
  notice?: ReactNode
  /** What can be decided about it, under the diff. */
  decision?: ReactNode
  /** The file the click was on — the sheet opens reading it. */
  initialPath: string
  onClose: () => void
  /** Re-probe status; the sheet drops its diffs when the inventory changes. */
  onRefresh: () => void
  refreshing: boolean
  /**
   * Diffs the caller already holds, keyed by path — used instead of asking git.
   * The chat opens this sheet on a file a RUN touched, and the change it wants
   * shown is the one that run made, which the transcript recorded. Re-probing
   * the worktree would show what the file holds now: the wrong answer the
   * moment anything was committed or edited again. With sources given there is
   * no working tree in play, so the re-probe control does not render.
   */
  sources?: Record<string, string> | undefined
}): JSX.Element {
  const reader = useDiffReader({ entries, initialPath, cwd, machineId, sources, commit, task })

  return (
    <AppSheet
      label={
        commit
          ? `Commit ${commit.shortSha}`
          : task
            ? 'All changes in this task'
            : 'Working tree changes'
      }
      testId="diff-sheet"
      className="app-sheet-diff"
      title={
        // A commit already HAS a name — its subject — so the sheet wears that
        // instead of the generic word, with the sha where the branch chip sits.
        // The reader arrived here from one row of a log; the title has to say
        // which row, or every commit's diff looks like the same sheet.
        commit ? (
          <span className="diff-sheet-title">
            <span className="diff-sheet-subject" title={commit.subject}>
              {commit.subject}
            </span>
            <span className="diff-sheet-branch" title={commit.sha}>
              <GitCommitHorizontal size={11} aria-hidden="true" />
              <bdi>{commit.shortSha}</bdi>
            </span>
          </span>
        ) : (
          <span className="diff-sheet-title">
            {task ? 'All changes in this task' : 'Changes'}
            {branch && (
              <span className="diff-sheet-branch" title={`on ${branch}`}>
                <GitBranch size={11} aria-hidden="true" />
                <bdi>{branch}</bdi>
                {task && <span className="diff-sheet-since">since {task.parent}</span>}
              </span>
            )}
          </span>
        )
      }
      toolbar={
        <span className="diff-sheet-toolbar">
          <DiffTools
            reader={reader}
            totalsTitle={
              commit
                ? 'Lines added and removed by this commit'
                : task
                  ? `Lines added and removed since ${task.parent}`
                  : 'Lines added and removed against HEAD'
            }
          />
          {!sources && !commit && (
            <IconButton label="Read the files again" disabled={refreshing} onClick={onRefresh}>
              {refreshing ? <Spinner size={14} /> : <RefreshCw size={14} aria-hidden="true" />}
            </IconButton>
          )}
        </span>
      }
      onClose={onClose}
    >
      {notice && <div className="diff-sheet-notice">{notice}</div>}
      <DiffReading
        reader={reader}
        empty={
          commit
            ? 'This commit touched no files.'
            : task
              ? 'Nothing has changed.'
              : 'Working tree clean.'
        }
        below={decision}
      />
    </AppSheet>
  )
}

/** Reading several files' diffs: which one, its cached answers, and how lines wrap. */
export function useDiffReader({
  entries,
  initialPath,
  cwd,
  machineId,
  sources,
  commit,
  task,
}: {
  entries: TaskFile[]
  initialPath: string
  cwd: string
  machineId?: MachineId | undefined
  sources?: Record<string, string> | undefined
  commit?: { sha: string } | undefined
  task?: { id: string; base: string } | undefined
}) {
  const [selected, setSelected] = useState(initialPath)
  const [wrap, setWrap] = usePersistedUiState<boolean>(DIFF_SHEET_WRAP_KEY, readWrap, writeWrap)
  // The inventory can change under the sheet (refresh, or an agent committing
  // while you read): fall back to the first file rather than an empty pane.
  const entryIndex = useMemo(
    () => new Map(entries.map((entry, index) => [entry.path, index])),
    [entries],
  )
  const current = entries[entryIndex.get(selected) ?? 0]
  const diffs = useDiffs({ entries, entry: current, cwd, machineId, sources, commit, task })
  const viewed = useViewed(task?.id, entries, diffs)
  const railRef = useRef<HTMLElement | null>(null)
  const selectedRef = useRef<HTMLButtonElement | null>(null)

  const move = useCallback(
    (delta: number) => {
      if (entries.length === 0) return
      const at = entryIndex.get(selected) ?? 0
      const next = entries[Math.min(entries.length - 1, Math.max(0, at + delta))]
      if (next) setSelected(next.path)
    },
    [entries, entryIndex, selected],
  )

  // j/k walk the files from anywhere in the sheet — the rail's own arrow keys
  // need it focused, and the reader's hands are usually on the diff. Arrow keys
  // are deliberately NOT bound globally: they scroll the diff, which is the
  // more common intent while reading one.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
      if (event.key !== 'j' && event.key !== 'k' && event.key !== 'v') return
      const target = event.target as HTMLElement | null
      if (target?.isContentEditable) return
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (event.key === 'v') {
        if (!viewed || !current || event.repeat) return
        event.preventDefault()
        viewed.toggle(current)
        return
      }
      event.preventDefault()
      move(event.key === 'j' ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move, viewed, current])

  // The rail follows the selection, so walking the list with the keyboard never
  // leaves the current row off-screen — and the focus goes with it, unless the
  // reader is somewhere else entirely, in which case taking their focus would
  // be the rudest thing this sheet could do. (The pane is keyed by path and
  // remounts at its own top.)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the path IS the trigger — the body reads the ref that follows it.
  useEffect(() => {
    const row = selectedRef.current
    if (!row) return
    row.scrollIntoView?.({ block: 'nearest' })
    if (railRef.current?.contains(document.activeElement)) row.focus({ preventScroll: true })
  }, [current?.path])

  const at = current ? (entryIndex.get(current.path) ?? 0) : 0
  return {
    entries,
    current,
    at,
    diffs,
    viewed,
    wrap,
    setWrap,
    setSelected,
    move,
    railRef,
    selectedRef,
  }
}

interface Viewed {
  has: (entry: TaskFile) => boolean
  /** Whether what is on screen can be remembered: it has been read, or git names it. */
  can: (entry: TaskFile) => boolean
  toggle: (entry: TaskFile) => void
}

/** The viewed marks of one task; undefined when these entries are not a task's. */
function useViewed(
  task: string | undefined,
  entries: readonly TaskFile[],
  diffs: DiffView,
): Viewed | undefined {
  const { files, set } = useViewedMarks(task)
  // A marked file with no id from git is read again, so its mark can be checked. One at a time:
  // there can be many, and none of them is what the reader is waiting for.
  useEffect(() => {
    if (!files) return
    let stopped = false
    const check = async (): Promise<void> => {
      for (const entry of entries) {
        if (stopped) return
        const mark = files[entry.path]
        if (mark && !stillViewed(mark, entry, undefined)) await diffs.load(entry)
      }
    }
    void check()
    return () => {
      stopped = true
    }
  }, [files, entries, diffs])
  return useMemo(() => {
    if (!files) return undefined
    const read = (entry: TaskFile): string | undefined => diffs.states.get(entry.path)?.mark
    const has = (entry: TaskFile): boolean => stillViewed(files[entry.path], entry, read(entry))
    const can = (entry: TaskFile): boolean =>
      entry.contents !== undefined || read(entry) !== undefined
    return {
      has,
      can,
      toggle: (entry) => {
        if (has(entry)) set(entry.path, null)
        else if (can(entry)) {
          const diff = read(entry)
          set(entry.path, {
            ...(entry.contents === undefined ? {} : { contents: entry.contents }),
            ...(diff === undefined ? {} : { diff }),
          })
        }
      },
    }
  }, [files, set, diffs])
}
type DiffReader = ReturnType<typeof useDiffReader>

/** The totals and the wrap toggle, for the header of whatever shows the reader. */
export function DiffTools({
  reader: { diffs, entries, wrap, setWrap },
  totalsTitle,
}: {
  reader: DiffReader
  totalsTitle: string
}): JSX.Element {
  return (
    <>
      {/* The totals land when every file has been visited: a figure that
          climbs while the reader visits files is a progress bar wearing a
          number's clothes. */}
      <DiffTotals cache={diffs} entries={entries} title={totalsTitle} />
      <IconButton
        label="Wrap long lines"
        aria-pressed={wrap}
        className="aria-pressed:bg-chip aria-pressed:text-text-strong"
        onClick={() => setWrap(!wrap)}
      >
        <WrapText size={14} aria-hidden="true" />
      </IconButton>
    </>
  )
}

/** The file rail and the chosen file's diff, for any sheet that shows changes. */
export function DiffReading({
  reader: { entries, current, at, diffs, viewed, wrap, setSelected, move, railRef, selectedRef },
  empty,
  below,
}: {
  reader: DiffReader
  /** What the pane says when there are no files. */
  empty: string
  /** Stays under the diff while it scrolls. */
  below?: ReactNode
}): JSX.Element {
  return (
    <div className="diff-sheet">
      {/* The rail is the settings rail's grammar — a column of buttons, the
          current one marked — rather than a listbox widget: the destinations
          ARE links to a pane, Tab walks them, and the arrow keys move the
          selection AND the focus with it. */}
      <nav
        ref={railRef}
        aria-label="Changed files"
        className="diff-rail"
        onKeyDown={(event) => {
          const step =
            event.key === 'ArrowDown'
              ? 1
              : event.key === 'ArrowUp'
                ? -1
                : event.key === 'Home'
                  ? -entries.length
                  : event.key === 'End'
                    ? entries.length
                    : 0
          if (step === 0) return
          event.preventDefault()
          move(step)
        }}
      >
        <div className="diff-rail-head">
          {viewed ? (
            <ViewedCount viewed={viewed} entries={entries} />
          ) : (
            `${entries.length} ${entries.length === 1 ? 'file' : 'files'}`
          )}
          <span className="diff-rail-hint">j / k</span>
        </div>
        {entries.map((entry) => (
          <FileRow
            key={entry.path}
            entry={entry}
            cache={diffs}
            viewed={viewed}
            selected={entry.path === current?.path}
            rowRef={entry.path === current?.path ? selectedRef : undefined}
            onSelect={() => setSelected(entry.path)}
          />
        ))}
      </nav>
      <div className="diff-pane">
        {current ? (
          <FilePane
            key={current.path}
            entry={current}
            cache={diffs}
            wrap={wrap}
            viewed={viewed}
            at={at}
            count={entries.length}
            move={move}
          />
        ) : (
          <div className="diff-empty">{empty}</div>
        )}
        {below}
      </div>
    </div>
  )
}

const ViewedCount = observer(function ViewedCount({
  viewed,
  entries,
}: {
  viewed: Viewed
  entries: readonly TaskFile[]
}): JSX.Element {
  const done = entries.filter((entry) => viewed.has(entry)).length
  return (
    <span>
      {done} of {entries.length} viewed
    </span>
  )
})

/** One rail row: axis badge, file name, its counts, and the folder it lives in. */
const FileRow = observer(function FileRow({
  entry,
  cache,
  viewed,
  selected,
  rowRef,
  onSelect,
}: {
  entry: TaskFile
  cache: DiffCache
  viewed: Viewed | undefined
  selected: boolean
  rowRef?: React.RefObject<HTMLButtonElement | null>
  onSelect: () => void
}): JSX.Element {
  const parsed = cache.states.get(entry.path)?.parsed
  const { dir, name } = splitPath(entry.path)
  const seen = viewed?.has(entry) === true
  // A read diff is newer than the list it was opened from.
  const counts = parsed
    ? parsed.binary
      ? null
      : parsed
    : entry.added === undefined
      ? null
      : { added: entry.added, removed: entry.removed ?? 0 }
  return (
    <FileHint word={entryStatus(entry)} path={entry.path} from={entry.renamedFrom}>
      <button
        ref={rowRef}
        type="button"
        aria-current={selected}
        data-pressable
        data-path={entry.path}
        data-viewed={seen || undefined}
        className="diff-file"
        onClick={onSelect}
      >
        <FileLetter
          letter={entryBadge(entry)}
          word={entryStatus(entry)}
          className={`diff-file-badge diff-tone-${entryTone(entry)}`}
        />
        <span className="diff-file-name">{name}</span>
        <span className="diff-file-counts">
          {counts && counts.added > 0 && <span className="diff-count-add">+{counts.added}</span>}
          {counts && counts.removed > 0 && (
            <span className="diff-count-del">−{counts.removed}</span>
          )}
          {(entry.binary || parsed?.binary) && <span className="diff-file-kind">binary</span>}
          {seen && (
            <>
              <Check size={12} aria-hidden="true" className="diff-file-seen" />
              <span className="sr-only">viewed</span>
            </>
          )}
        </span>
        {dir !== '' && (
          <span className="diff-file-dir" dir="rtl">
            <bdi>{dir}</bdi>
          </span>
        )}
      </button>
    </FileHint>
  )
})

const DiffTotals = observer(function DiffTotals({
  cache,
  entries,
  title,
}: {
  cache: DiffCache
  entries: readonly TaskFile[]
  title: string
}): JSX.Element | null {
  // A task's list arrives with its counts; the others are counted as they are read.
  const listed = entries.some((entry) => entry.added !== undefined)
  const totals = listed ? changeTotals(entries) : cache.totals
  if (entries.length === 0 || (!listed && cache.totals.settled !== entries.length)) return null
  return (
    <span className="diff-sheet-totals" title={title}>
      <span className="diff-count-add">+{totals.added}</span>
      <span className="diff-count-del">−{totals.removed}</span>
    </span>
  )
})

/** The reading half: what happened to this file, then the diff itself. */
const FilePane = observer(function FilePane({
  entry,
  cache,
  wrap,
  viewed,
  at,
  count,
  move,
}: {
  entry: StatusEntry
  cache: DiffCache
  wrap: boolean
  viewed: Viewed | undefined
  /** This file's place among `count` files. */
  at: number
  count: number
  move: (delta: number) => void
}): JSX.Element {
  const state = cache.states.get(entry.path)
  const { dir, name } = splitPath(entry.path)
  const parsed = state?.parsed
  return (
    <>
      <header className="diff-head">
        <span className="diff-head-path">
          {dir !== '' && <span className="diff-head-dir">{dir}/</span>}
          <span className="diff-head-name">{name}</span>
        </span>
        <span className="diff-head-status">
          {entryStatus(entry)}
          {entry.renamedFrom && <span className="diff-head-from"> from {entry.renamedFrom}</span>}
        </span>
        {parsed && !parsed.binary && (
          <span className="diff-head-counts">
            <span className="diff-count-add">+{parsed.added}</span>
            <span className="diff-count-del">−{parsed.removed}</span>
          </span>
        )}
        {viewed && (
          <Hint label={viewed.can(entry) ? 'Mark as viewed' : 'Not read yet'} shortcut="v">
            <label className="diff-head-viewed" htmlFor="diff-viewed">
              <Checkbox
                id="diff-viewed"
                checked={viewed.has(entry)}
                disabled={!viewed.can(entry) && !viewed.has(entry)}
                onCheckedChange={() => viewed.toggle(entry)}
              />
              Viewed
            </label>
          </Hint>
        )}
        {count > 1 && (
          <span className="diff-head-steps">
            <IconButton
              label="Previous file"
              shortcut="k"
              size="xs"
              disabled={at === 0}
              onClick={() => move(-1)}
            >
              <ChevronUp aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Next file"
              shortcut="j"
              size="xs"
              disabled={at === count - 1}
              onClick={() => move(1)}
            >
              <ChevronDown aria-hidden="true" />
            </IconButton>
          </span>
        )}
      </header>
      <div className="diff-scroll" data-wrap={wrap ? 'on' : 'off'}>
        {state?.note ? (
          <div className="diff-notice">{state.note}</div>
        ) : state?.error ? (
          <div className="diff-notice diff-notice-error">{state.error}</div>
        ) : !parsed ? (
          <DiffSkeleton />
        ) : parsed.binary ? (
          // Git's own line names both blobs; the reader only needs the fact.
          <div className="diff-notice">{BINARY_FILE}</div>
        ) : parsed.rows.length === 0 ? (
          <div className="diff-notice">
            {entry.untracked
              ? 'This file is empty.'
              : 'No textual change — only file mode or metadata differs.'}
          </div>
        ) : (
          <>
            <DiffLines rows={parsed.rows} />
            {parsed.truncated > 0 && (
              <div className="diff-notice">
                {parsed.truncated.toLocaleString()} further lines are not shown — this diff is
                longer than the viewer renders.
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
})

/**
 * Loading is a shape (POD-394): the diff arrives as lines, so the wait is drawn
 * as lines of the right rhythm rather than as a spinner in the middle of the
 * pane or a sentence where the code goes.
 */
function DiffSkeleton(): JSX.Element {
  return (
    <div className="diff-skeleton" aria-hidden="true">
      {SKELETON_WIDTHS.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed decorative list
        <span key={i} className="diff-skeleton-line" style={{ width: `${w}%` }} />
      ))}
    </div>
  )
}

const SKELETON_WIDTHS = [38, 62, 47, 71, 29, 55, 66, 41, 58, 34, 49, 63]

// ---------------------------------------------------------------------------
// the diff cache
// ---------------------------------------------------------------------------

type DiffCache = DiffView

/** The sheet owns one answer model per inventory/source identity. */
function useDiffs({
  entries,
  entry,
  cwd,
  machineId,
  sources,
  commit,
  task,
}: {
  entries: StatusEntry[]
  entry: StatusEntry | undefined
  cwd: string
  machineId?: MachineId
  sources?: Record<string, string>
  commit?: { sha: string }
  task?: { base: string } | undefined
}): DiffView {
  const refreshSignal = useCheckoutSignal(machineId, cwd)
  const {
    diff: gitDiffFile,
    commitDiffFile: gitCommitDiffFile,
    sinceDiffFile: gitSinceDiffFile,
    read: readFileScoped,
  } = useCommands<Trpc>().files
  const commitSha = commit?.sha
  const sinceSha = task?.base
  // biome-ignore lint/correctness/useExhaustiveDependencies: the inventory is part of this opening's identity.
  const view = useMemo(
    () =>
      new DiffView(
        cwd,
        machineId,
        { gitDiffFile, gitCommitDiffFile, gitSinceDiffFile, readFileScoped, refreshSignal },
        sources,
        commitSha,
        sinceSha,
      ),
    [
      refreshSignal,
      entries,
      cwd,
      machineId,
      sources,
      commitSha,
      sinceSha,
      gitDiffFile,
      gitCommitDiffFile,
      gitSinceDiffFile,
      readFileScoped,
    ],
  )
  const lifetime = useMemo(() => ({ view, mounted: false }), [view])
  useEffect(() => {
    lifetime.mounted = true
    view.open()
    return () => {
      lifetime.mounted = false
      // Effect replay reopens the same owner synchronously. Retire real closes
      // after that replay window so the selected read remains single-flight.
      queueMicrotask(() => {
        if (!lifetime.mounted) view.close()
      })
    }
  }, [view, lifetime])
  useEffect(() => {
    if (entry) void view.load(entry)
  }, [view, entry])
  return view
}

// ---------------------------------------------------------------------------

/** Wrapping is a reading preference, so it outlives the sheet that set it. It
 *  is device-local UI state with a declared home (POD-329), which is why it is
 *  read through the ui-state collection rather than a key of this file's own. */
const readWrap = (raw: string | null): boolean => raw === '1'
const writeWrap = (on: boolean): string => (on ? '1' : '0')
