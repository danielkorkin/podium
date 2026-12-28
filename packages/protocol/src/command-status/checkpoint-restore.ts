/**
 * `checkpoint.restore` AS A PERSON SEES IT (POD-17): putting files back to an earlier turn, or to
 * the last commit. Before any file changes, the machine saves the files as they are, so every
 * restore can itself be undone.
 */
import type { CheckpointRestoreCommandResult } from '../messages/checkpoints'
import { defineCommandStatus } from './define'

type Result = Partial<CheckpointRestoreCommandResult>

export const CHECKPOINT_RESTORE_KIND = 'checkpoint.restore'

const files = (count: number): string => (count === 1 ? '1 file' : `${count} files`)

export const checkpointRestoreStatus = defineCommandStatus<
  Result,
  | 'working'
  | 'shared'
  | 'merging'
  | 'gone'
  | 'kept'
  | 'refused'
  | 'not-saved'
  | 'repo-busy'
  | 'git-locked'
  | 'git-failed'
  | 'check-files'
>({
  kind: CHECKPOINT_RESTORE_KIND,
  title: 'Restore files',
  running: 'Restoring files',
  cancel: 'before-start',
  done: (result) => {
    const total = result.total ?? 0
    if (total === 0) return 'Nothing to restore: the files were already like that'
    const kept = result.keptTotal ?? 0
    return `${files(total)} restored${kept > 0 ? `; ${files(kept)} left alone` : ''}`
  },
  shortfall: (result) =>
    (result.total ?? 0) === 0 && (result.keptTotal ?? 0) > 0 ? 'kept' : undefined,
  detail: (result) => {
    const lines = (result.kept ?? []).map(({ path, reason }) =>
      reason === 'submodule'
        ? `${path}: left alone, it is a repository of its own`
        : `${path}: left alone, Podium has no copy of it (ignored by git, or too large)`,
    )
    if (result.error) lines.unshift(result.error)
    return lines.length ? lines : undefined
  },
  reasons: {
    working:
      'An agent is in the middle of a turn in this folder. Nothing was changed. Wait for it to finish or stop it, then try again.',
    shared:
      'Other sessions work in this folder too, so all files cannot be restored at once. Nothing was changed. Restore single files instead.',
    merging:
      'A merge or rebase is unfinished in this folder, and this would disturb it. Nothing was changed. Finish or abort it, then try again.',
    gone: 'This checkpoint is no longer kept. Nothing was changed. Pick a newer one.',
    kept: 'The files were left alone: Podium has no copy of what is there now, so it could not be undone.',
    refused: 'The folder is not in a registered repository. Nothing was changed.',
    'not-saved':
      'The files as they are now could not be saved first, so nothing was changed. See the detail.',
    'repo-busy': 'The repository was busy; nothing was changed. Try again.',
    'git-locked':
      'Git is locked by another process. Nothing was changed. Wait for it to finish, then try again.',
    'git-failed':
      'Git could not restore every file. The files as they were are the newest checkpoint. See the detail.',
    'check-files':
      '{machine} restarted while it restored files. Check them; the files as they were are the newest checkpoint.',
  },
})
