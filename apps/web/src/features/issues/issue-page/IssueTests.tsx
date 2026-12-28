/**
 * THE TASK'S TESTS (POD-13): the last run its machine reported, never what an agent said of it.
 *
 * "Tests not run" shows for a project that names a test command. A result says which commit it
 * tested and when, and says so when the code has changed since. The words are the shared
 * `issueTestsView`; the project's commands are approved here as for a setup.
 */

import { useCommands } from '@podium/client-core/react'
import { type IssueTestsView, issueTestsView } from '@podium/client-graph/issue-tests'
import { LoaderCircle } from 'lucide-react'
import type { JSX } from 'react'
import { Suspense, useState } from 'react'
import { toast } from 'sonner'
import type { IssueViewModel } from '@/app/store'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Button } from '@/components/ui/button'
import { throughRestarts } from '@/lib/chunk-recovery'
import { lazy } from '@/lib/lazy-surface'
import { cn } from '@/lib/utils'
import { SectionHeading } from './chrome'
import { IssueAge } from './IssueAge'
import { issueObserver as observer } from './issue-observer'

const ProjectCommandsReviewDialog = lazy(() =>
  throughRestarts(() => import('./ProjectCommandsReviewDialog')).then((module) => ({
    default: module.ProjectCommandsReviewDialog,
  })),
)

const FAILURES_SHOWN = 5

const TONE: Record<IssueTestsView['tone'], string> = {
  neutral: 'text-text-dim',
  success: 'text-success',
  failure: 'text-destructive',
  warning: 'text-warning',
}

const failed = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

export const IssueTests = observer(function IssueTests({
  issue,
}: {
  issue: IssueViewModel
}): JSX.Element | null {
  const pool = useWorklistPool()
  const commands = useCommands<Trpc>().sessions
  const [asking, setAsking] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [all, setAll] = useState(false)
  const view = pool && issueTestsView(pool, pool.issueObject(issue.id))
  if (!view) return null
  const record = view.command?.record
  const review = view.canRun ? record?.reviewToApprove : undefined
  const run = (approve?: string) => {
    setAsking(true)
    void commands
      .runTests(issue.id, approve)
      .catch(failed)
      .finally(() => setAsking(false))
  }
  const failures = all ? view.failures : view.failures.slice(0, FAILURES_SHOWN)
  const hidden = view.failures.length - failures.length
  return (
    <section className="mb-9" data-testid="issue-tests" aria-label="Tests">
      <SectionHeading>Tests</SectionHeading>
      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
        <span
          data-testid="issue-tests-badge"
          className={cn(
            'rounded-full border border-current/30 px-2 py-px font-medium text-[12px]',
            TONE[view.tone],
          )}
        >
          {view.badge}
        </span>
        {view.counts && <span>{view.counts}</span>}
        {view.endedAt && (
          <span className="text-[12px] text-text-dim">
            {view.commit && (
              <>
                on <span className="font-mono">{view.commit}</span>
                {view.uncommitted && ' with uncommitted changes'},{' '}
              </>
            )}
            <IssueAge stamp={view.endedAt} />
          </span>
        )}
        <span className="ml-auto flex gap-1">
          {review ? (
            <Button type="button" size="sm" disabled={asking} onClick={() => setReviewing(true)}>
              Review
            </Button>
          ) : (
            view.canRun && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={asking}
                onClick={() => run()}
              >
                {view.endedAt ? 'Run again' : 'Run tests'}
              </Button>
            )
          )}
          {record?.canCancel && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void commands.cancelEffect(record.id).catch(failed)}
            >
              {record.cancelLabel}
            </Button>
          )}
          {record?.canDismiss && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void commands.dismissEffect(record.id).catch(failed)}
            >
              Dismiss
            </Button>
          )}
        </span>
      </div>
      {view.command && (
        <p
          role="status"
          className="mt-1.5 flex items-center gap-1.5 text-[13px] text-muted-foreground"
        >
          {record?.inFlight && (
            <LoaderCircle size={12} className="flex-none animate-spin" aria-hidden="true" />
          )}
          {view.command.line}
        </p>
      )}
      {view.stale && <p className="mt-1.5 text-[13px] text-warning">{view.stale}</p>}
      {view.comparedAt && (
        <p className="mt-1.5 text-[12px] text-text-dim">
          Same code when last checked, <IssueAge stamp={view.comparedAt} />. Edits show when the
          agent’s turn ends or on a commit.
        </p>
      )}
      {view.notes.map((note) => (
        <p key={note} className="mt-1 break-words text-[12px] text-text-dim">
          {note}
        </p>
      ))}
      {failures.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5 text-[12px]" aria-label="Failed tests">
          {failures.map((failure, index) => (
            // Two failures of one run may carry the same name; the list never reorders.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <li key={index} className="min-w-0">
              <p className="break-words font-mono">
                {failure.suite && <span className="text-text-dim">{failure.suite} › </span>}
                {failure.name}
              </p>
              {failure.message && (
                <p className="line-clamp-2 break-words text-text-dim">{failure.message}</p>
              )}
            </li>
          ))}
          {hidden > 0 ? (
            <li>
              <button
                data-pressable
                type="button"
                className="text-text-dim hover:text-foreground hover:underline"
                onClick={() => setAll(true)}
              >
                {hidden + view.unnamed} more failed
              </button>
            </li>
          ) : (
            view.unnamed > 0 && <li className="text-text-dim">and {view.unnamed} more failed</li>
          )}
        </ul>
      )}
      {view.output && (
        <details className="mt-2 text-[12px]">
          <summary className="cursor-pointer text-text-dim">End of the output</summary>
          <pre className="mt-1.5 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono">
            {view.output}
          </pre>
        </details>
      )}
      {review && reviewing && (
        <Suspense fallback={null}>
          <ProjectCommandsReviewDialog
            review={review}
            approveLabel="Allow and run tests"
            onClose={() => setReviewing(false)}
            onApprove={() => {
              setReviewing(false)
              run(review.hash)
            }}
          />
        </Suspense>
      )}
    </section>
  )
})
