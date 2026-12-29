# Checkpoints and file undo

Podium saves the files of a checkout at the start and the end of every agent turn, for every
harness, and can put them back: all files or one, to a checkpoint, or one file to the last commit
("discard"). Only files go back. The conversation stays as it is, and the agents in the folder get
a message naming the files that changed.

Code: `apps/daemon/src/checkpoints/` (taking, listing, restoring),
`apps/server/src/modules/git/checkpoint-restore.ts` (the machine command and the message to the
agents), `packages/client-graph/src/checkpoints-view.ts` and
`apps/web/src/features/git/CheckpointsSection.tsx` (the list and the restore dialog).

They are saved for everybody, with no feature to turn on. Open them on the web from **Checkpoints**
on the task's page (a task with a worktree) or **Checkpoints…** in an agent session's menu.
The Git panel, a Labs feature, shows the same list. The phone app has no view of them.

## How one is stored

A checkpoint is a git commit without a parent, held by a ref under `refs/podium/checkpoints/`. It
is made with a scratch copy of the index, so the real index, `HEAD`, the branches and `git status`
do not change. None is made when nothing changed since the newest one. The newest 50 of each
checkout are kept.

Left out: files git ignores, repositories inside the checkout, and untracked files over 10 MB (or
past 200 MB or 20,000 untracked files in one checkpoint). A restore never overwrites or deletes a
file it could not save first; it leaves it in place and names it.

## Limits

- **Agents are told at once, as a turn of their own.** An idle agent starts a short turn to read the
  message, so restoring all files, an undo included, is refused until that turn ends. The first
  checkpoint after a restore can be marked approximate, because the files are that new.
- **The start of a turn is seen just after it began.** When nothing changed since the turn before
  ended, that turn's last checkpoint is this turn's start, and none is made. When the agent had
  already changed a file, the checkpoint is marked approximate, and the list says so.
- **Checkpoints stay on their machine.** They are refs in that machine's repository. A session
  handed to another machine starts there with no checkpoints; the old ones stay behind until the
  old worktree is removed.
- **A normal `git push` does not send them**, but `git push --mirror` sends every ref, these too.
- A checkpoint holds files only: not what is staged, not the branch, not a stash.

## When a restore is refused

The machine decides at the moment it runs, and looks again after it has saved the files:

| State of the folder | All files | One file from a checkpoint | Discard |
|---|---|---|---|
| An agent is mid-turn | refused | after the person agreed | after the person agreed |
| The repository's main folder, or another agent runs there | refused | yes | yes |
| A merge, rebase, cherry-pick or revert is unfinished | refused | yes; the index is left alone | refused |
| The files could not be saved first | refused | refused | refused |

## Clean-up

The checkpoints of a worktree go after the server ordered its removal (`worktree.free` or
`issue.cleanup`) and git no longer registers it. A missing folder alone proves nothing: the disk
may be unmounted, or the folder moved. A worktree a person removes by hand keeps its refs; list
them with `git for-each-ref refs/podium/checkpoints`.
