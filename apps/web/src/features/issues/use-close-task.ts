import { useCommands, useUi } from '@podium/client-core/react'
import { runInAction } from 'mobx'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'

/** The words of the toast: one task by its name, several by their number. */
export function closedMessage(titles: readonly string[]): string {
  return titles.length === 1 ? `Closed “${titles[0]}”` : `Closed ${titles.length} tasks`
}

/**
 * CLOSING A TASK YOURSELF. You already know it is done, so it moves to Closed at
 * once instead of waiting in the list to be put away, and the toast undoes it.
 * A task an agent finishes keeps its place under "N finished": that one is news.
 *
 * The close is written first: the server refuses to put away an unfinished task.
 */
export function useCloseTask(): (
  ids: string | readonly string[],
  reason?: string,
) => Promise<unknown> {
  const commands = useCommands<Trpc>()
  const close = commands.issues.close
  const setTucked = commands.issues.setTucked
  const update = commands.issues.update
  const pool = useWorklistPool()
  const ui = useUi()
  return useCallback(
    async (idOrIds, reason) => {
      const ids = typeof idOrIds === 'string' ? [idOrIds] : idOrIds
      // Read at the press, before the close repaints it.
      const was = runInAction(() =>
        ids.map((id) => {
          const issue = pool?.issueObject(id)
          return {
            id,
            title: issue?.title ?? 'task',
            stage: issue?.stage,
            staffed: issue?.presentMembers.some((session) => session.open) ?? false,
            // Only a task with a row of its own has a place in Closed to move to.
            listed: issue !== undefined && !issue.parentId,
          }
        }),
      )
      const selected = ui.selectedIssueId
      await Promise.all(
        was.map(async (task) => {
          await close(task.id, reason)
          if (task.listed) await setTucked(task.id, true)
        }),
      )
      if (!pool) return
      const undo = async (): Promise<void> => {
        await Promise.all(
          was.map(async (task) => {
            await update(task.id, { stage: (task.stage ?? 'backlog') as 'backlog' })
            if (task.listed) await setTucked(task.id, false)
          }),
        )
        if (selected && ids.includes(selected) && !ui.selectedIssueId)
          ui.setSelectedIssueId(selected)
      }
      toast(closedMessage(was.map((task) => task.title)), {
        // The server stops the agents with the close; reopening starts nothing.
        ...(was.some((task) => task.staffed)
          ? { description: 'Its agents were stopped. Undo reopens the task without them.' }
          : {}),
        action: {
          label: 'Undo',
          onClick: () =>
            void undo().catch((error: unknown) =>
              toast.error(error instanceof Error ? error.message : String(error)),
            ),
        },
      })
    },
    [close, setTucked, update, pool, ui],
  )
}
