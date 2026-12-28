import { relativeTime } from '@podium/client-core/focus'
import { type CheckpointsView, checkpointLabel } from '@podium/client-graph/checkpoints-view'
import { here } from '@podium/client-graph/lookup'
import { observer } from '@podium/client-graph/react'
import type { CheckpointFile, CheckpointWire } from '@podium/protocol'
import { ChevronRight, Undo2, X } from 'lucide-react'
import type { JSX } from 'react'
import { useWorklistPool } from '@/app/store-worklist-pool'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DiffSheet } from './DiffSheet'
import type { StatusEntry } from './git-panel'

/**
 * CHECKPOINTS in the Git panel (POD-17): the files as they were at every agent turn. A row
 * unfolds to what restoring it would change now; a file there opens the diff sheet. Restoring
 * always passes through {@link RestoreDialog}.
 */
export const CheckpointsSection = observer(function CheckpointsSection({
  view,
  now,
}: {
  view: CheckpointsView
  now: number
}): JSX.Element {
  const { list, checkpoints } = view
  return (
    <div className="flex-none border-b border-border pb-1.5" data-testid="checkpoints">
      <div className="px-3 pt-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
        Checkpoints
      </div>
      <div className="px-3 pb-1.5 text-[10.5px] leading-snug text-muted-foreground/60">
        Your files at each agent turn. Restoring changes files only, not the conversation.
      </div>
      <RestoreOutcome view={view} />
      {list.error ? (
        <div className="px-3 pb-2 text-[11px] text-destructive">{list.error}</div>
      ) : list.answer && checkpoints.length === 0 ? (
        <div className="px-3 pb-2 text-[11px] text-muted-foreground/70">
          None yet. The first is saved at the next agent turn.
        </div>
      ) : null}
      <ul>
        {view.shown.map((checkpoint) => (
          <li key={checkpoint.id}>
            <CheckpointRow view={view} checkpoint={checkpoint} now={now} />
          </li>
        ))}
      </ul>
      {view.hiddenCount > 0 && (
        <button
          data-pressable
          type="button"
          className="cursor-pointer px-3 py-1 text-[11px] text-muted-foreground hover:text-foreground"
          onClick={() => view.showAll()}
        >
          Show {view.hiddenCount} older
        </button>
      )}
      <CheckpointPatch view={view} />
    </div>
  )
})

const CheckpointRow = observer(function CheckpointRow({
  view,
  checkpoint,
  now,
}: {
  view: CheckpointsView
  checkpoint: CheckpointWire
  now: number
}): JSX.Element {
  const pool = useWorklistPool()
  const session =
    checkpoint.sessionId && pool ? here(pool.model('session', checkpoint.sessionId)) : undefined
  const open = view.openId === checkpoint.id
  const who = session ? session.name || session.title : undefined
  return (
    <>
      <button
        data-pressable
        type="button"
        aria-expanded={open}
        title={`${new Date(checkpoint.at).toLocaleString()}${who ? `\n${who}` : ''}`}
        onClick={() => view.toggle(checkpoint.id)}
        className="group flex w-full cursor-pointer items-center gap-1.5 px-3 py-[3px] text-left text-[11px] leading-[1.6] hover:bg-secondary/40"
      >
        <ChevronRight
          size={11}
          aria-hidden="true"
          className={`flex-none text-muted-foreground/50 transition-transform group-hover:text-muted-foreground ${
            open ? 'rotate-90' : ''
          }`}
        />
        <span className="flex-none text-secondary-foreground">{checkpointLabel(checkpoint)}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground/70">{who}</span>
        {!!checkpoint.changed && (
          <span
            className="flex-none text-[10px] text-muted-foreground/70"
            title="Files changed since the checkpoint before it"
          >
            {files(checkpoint.changed)}
          </span>
        )}
        <span className="flex-none text-[10px] text-muted-foreground/60">
          {relativeTime(checkpoint.at, now)}
        </span>
      </button>
      {open && <CheckpointChanges view={view} checkpoint={checkpoint} />}
    </>
  )
})

/** The unfolded row: what restoring the checkpoint would change now. */
const CheckpointChanges = observer(function CheckpointChanges({
  view,
  checkpoint,
}: {
  view: CheckpointsView
  checkpoint: CheckpointWire
}): JSX.Element {
  const { answer, error } = view.diff
  const blocked = view.wholeBlocked
  return (
    <div
      className="mb-1 ml-[17px] border-l border-border pl-3"
      data-testid={`checkpoint-files-${checkpoint.id}`}
    >
      {checkpoint.approximate && (
        <p className="py-1 pr-3 text-[10.5px] leading-snug text-muted-foreground/80">
          The agent was already editing when this was saved, so it may hold some of that turn’s
          changes.
        </p>
      )}
      {error ? (
        <div className="py-1 text-[11px] text-destructive">{error}</div>
      ) : !answer ? (
        <div className="py-1 text-[11px] text-muted-foreground/70">Comparing…</div>
      ) : answer.gone ? (
        <div className="py-1 text-[11px] text-muted-foreground/70">
          This checkpoint is no longer kept.
        </div>
      ) : answer.total === 0 ? (
        <div className="py-1 text-[11px] text-muted-foreground/70">
          The files are the same as now.
        </div>
      ) : (
        <>
          <div className="py-1 text-[10.5px] text-muted-foreground/80">
            Restoring would change {files(answer.total)}:
          </div>
          <ul>
            {answer.files.map((file) => (
              <li key={file.path} className="group/file flex items-center pr-2">
                <button
                  data-pressable
                  type="button"
                  title={`${CHANGE[file.status]} — ${file.path}\nOpen the diff`}
                  onClick={() => view.read(file)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-[3px] text-left font-mono text-[11px] leading-[1.6] hover:bg-secondary/40"
                >
                  <span
                    className={`w-[2.5ch] flex-none font-semibold ${
                      file.status === 'D' ? 'text-destructive' : 'text-muted-foreground/70'
                    }`}
                  >
                    {file.status}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-secondary-foreground" dir="rtl">
                    <bdi>{file.path}</bdi>
                  </span>
                </button>
                <RowAction
                  title="Restore this file"
                  label={`Restore ${file.path}`}
                  disabled={view.busy}
                  onClick={() => view.ask({ checkpoint, paths: [file.path] })}
                />
              </li>
            ))}
          </ul>
          {answer.total > answer.files.length && (
            <div className="py-1 text-[10.5px] text-muted-foreground/70">
              and {files(answer.total - answer.files.length)} more
            </div>
          )}
          <div className="flex flex-col items-start gap-1 py-1.5 pr-3">
            <Button
              variant="outline"
              size="sm"
              className="h-6 text-[11px]"
              disabled={view.busy || blocked !== undefined}
              onClick={() => view.ask({ checkpoint })}
            >
              Restore all files…
            </Button>
            {blocked && (
              <span className="text-[10.5px] leading-snug text-muted-foreground/80">{blocked}</span>
            )}
          </div>
        </>
      )}
    </div>
  )
})

/** A file row's restore or discard: shown on hover and focus, always there for a touch screen. */
export function RowAction({
  title,
  label,
  disabled,
  onClick,
}: {
  /** The tooltip; `label` names the file too, for a screen reader. */
  title: string
  label: string
  disabled: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="size-5 flex-none text-muted-foreground opacity-0 focus-visible:opacity-100 group-hover/file:opacity-100 [@media(hover:none)]:opacity-100"
      title={title}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Undo2 size={11} aria-hidden="true" />
    </Button>
  )
}

/** How the last restore asked for here went, with its undo. */
const RestoreOutcome = observer(function RestoreOutcome({
  view,
}: {
  view: CheckpointsView
}): JSX.Element | null {
  const text = view.restore?.statusText
  const { undo } = view
  if (view.restoreId === null && view.refusal === null) return null
  const failed = view.refusal !== null || view.restore?.unsuccessful === true
  return (
    <div
      role="status"
      className="mx-3 mb-2 flex items-start gap-1.5 rounded-md bg-secondary/50 px-2 py-1.5 text-[11px] leading-snug"
    >
      <div
        className={`min-w-0 flex-1 ${failed ? 'text-destructive' : 'text-secondary-foreground'}`}
      >
        {view.refusal ?? text?.line ?? 'Asking the machine…'}
        {[...(text?.detail ?? []), ...view.keptLines].map((line) => (
          <div key={line} className="break-words text-muted-foreground">
            {line}
          </div>
        ))}
      </div>
      {undo && (
        <Button
          variant="outline"
          size="sm"
          className="h-5 flex-none px-1.5 text-[11px]"
          onClick={() => view.ask(undo)}
        >
          Undo
        </Button>
      )}
      {!view.busy && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-5 flex-none text-muted-foreground"
          title="Dismiss"
          aria-label="Dismiss"
          onClick={() => view.putAway()}
        >
          <X size={11} aria-hidden="true" />
        </Button>
      )}
    </div>
  )
})

/** The dialog every restore and discard passes through. */
export const RestoreDialog = observer(function RestoreDialog({
  view,
}: {
  view: CheckpointsView
}): JSX.Element {
  const ask = view.asking
  const { deletes, blocked, changes } = view
  const discard = ask !== null && ask.checkpoint === undefined
  const one = ask?.paths?.at(-1)
  const at = ask?.checkpoint && new Date(ask.checkpoint.at).toLocaleString()
  return (
    <AlertDialog open={ask !== null} onOpenChange={(open) => !open && view.cancel()}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {discard
              ? 'Discard changes?'
              : ask?.undo
                ? 'Undo the last restore?'
                : one
                  ? 'Restore this file?'
                  : 'Restore all files?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {one ? <span className="font-mono text-[12px] break-all">{one}</span> : 'Every file'}{' '}
            {discard
              ? 'goes back to the last commit, staged changes included.'
              : `goes back to how it was at ${at ?? ''}.`}{' '}
            The files as they are now are saved as a checkpoint first, so you can undo this.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {blocked ? (
          <p role="alert" className="text-[13px] text-destructive">
            {blocked}
          </p>
        ) : !view.asked.answer ? (
          <p className="text-[13px] text-muted-foreground">Checking the folder…</p>
        ) : (
          <div className="flex min-w-0 flex-col gap-2 text-[13px]">
            {view.warnsWorking && (
              <p role="alert" className="text-warning">
                An agent is in the middle of a turn here. It may write this file again, or work from
                what it read before.
              </p>
            )}
            {!one && changes !== undefined && <p>{files(changes)} will change.</p>}
            {deletes.length > 0 && (
              <div>
                <p>
                  {view.deletesMore ? 'At least ' : ''}
                  {files(deletes.length)} will be deleted, because{' '}
                  {deletes.length === 1 ? 'it was' : 'they were'} added later:
                </p>
                <ul
                  className="mt-1 max-h-40 overflow-y-auto rounded-md border border-border px-2 py-1 font-mono text-[11px]"
                  data-testid="restore-deletes"
                >
                  {deletes.map((path) => (
                    <li key={path} className="break-all">
                      {path}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-muted-foreground">
              Files Podium cannot save (ignored by git, or new and over 10 MB) stay as they are.
              Agents in this folder are told which files changed.
            </p>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={discard ? 'destructive' : 'default'}
            disabled={!view.canConfirm}
            onClick={() => void view.confirm()}
          >
            {discard
              ? 'Discard changes'
              : ask?.undo
                ? 'Undo'
                : one
                  ? 'Restore file'
                  : 'Restore all'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
})

/** One file's change, in the sheet the working tree's diffs use: from now to the checkpoint. */
const CheckpointPatch = observer(function CheckpointPatch({
  view,
}: {
  view: CheckpointsView
}): JSX.Element | null {
  const file = view.reading
  if (!file) return null
  if (view.patch.error)
    return <div className="px-3 py-1 text-[11px] text-destructive">{view.patch.error}</div>
  if (view.patch.answer === undefined) return null
  return (
    <DiffSheet
      cwd={view.root}
      machineId={view.machineId}
      entries={[entryOf(file)]}
      sources={{ [file.path]: view.patch.answer }}
      initialPath={file.path}
      refreshing={false}
      onRefresh={() => {}}
      onClose={() => view.stopReading()}
    />
  )
})

const entryOf = (file: CheckpointFile): StatusEntry => ({
  x: file.status,
  y: ' ',
  path: file.path,
  untracked: false,
  committed: true,
})

const CHANGE = { A: 'Comes back', M: 'Changes', D: 'Will be deleted' } as const
const files = (count: number): string => (count === 1 ? '1 file' : `${count} files`)
