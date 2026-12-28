/**
 * Mounted once in the app shell: loads and shows the New task dialog, filled in, only once
 * something calls `openNewTask`.
 */
import { observer } from '@podium/client-graph/react'
import { type JSX, Suspense } from 'react'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { closeNewTask, newTaskRequest } from './open-new-task'

const NewIssueDialog = lazy(() =>
  throughRestarts(() => import('./NewIssueDialog')).then((module) => ({
    default: module.NewIssueDialog,
  })),
)

export const NewTaskHost = observer(function NewTaskHost(): JSX.Element | null {
  const request = newTaskRequest()
  if (!request) return null
  return (
    <Suspense fallback={null}>
      {/* Each request is a new form, so nothing of the last one is left in it. */}
      <NewIssueDialog key={request.opening} initial={request} onClose={closeNewTask} />
    </Suspense>
  )
})
