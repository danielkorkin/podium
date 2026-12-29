/**
 * RUN PROGRESS (POD-647) — the runs list and one run's card, over the workflows
 * slice's `currentStepOf` / `runAdvances` / `runAttribution` /
 * `runSubjectReference` rather than re-deriving each in render.
 *
 * ---------------------------------------------------------------------------
 * THE SUBJECT IS RESOLVED AGAINST A PARTIAL WORLD, AND IT NEVER SPINS
 * ---------------------------------------------------------------------------
 *
 * A run names the issue or session it advances. That referent may be one the
 * principal cannot see, and the client has no way to distinguish "invisible"
 * from "still arriving" for it: the run arrives whole from an RPC read, so there
 * is no in-flight fetch that could later complete. Given that, the ONLY
 * rendering that is honest in every case is an OPAQUE REFERENCE — the id, marked
 * as inaccessible. A spinner would be the loading-forever defect (§3.1.2) and a
 * strikethrough would render not-visible as removed, which under the scoped feed
 * is simply false.
 *
 * ---------------------------------------------------------------------------
 * ATTRIBUTION IS READ, NEVER ASSERTED
 * ---------------------------------------------------------------------------
 *
 * The history rows come from `workflows.status`, asked for when the card's history
 * is opened (POD-6676: it grows, so it is not on the synced run). The server projects
 * from `workflow_events` — columns stamped from the authenticated transport. The
 * card shows the PAIR: who acted, and which human they acted for. A row with no
 * human is shown as such rather than attributed to the operator by default.
 */
import { currentStepOf, runAdvances, runAttribution } from '@podium/client-core/values'
import { type WorkflowRights, workflowCommands } from '@podium/client-core/workflow-commands'
import { formatTime } from '@podium/client-graph/cron-format'
import {
  useRunHistory,
  type WorkflowRunRow,
  type WorkflowsSource,
} from '@podium/client-graph/use-workflows'
import { LOADING } from '@podium/client-graph/worklist/rollup'
import { Check, ChevronDown, ChevronRight, ListChecks, TriangleAlert } from 'lucide-react'
import type { JSX } from 'react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { EmptyState, InlineError, LoadingState } from '@/components/ui/states'
import { cn } from '@/lib/utils'
import { useWorkflowSubject } from './readers'
import { TargetName } from './target-picker'
import { CommandButton, OpaqueReference, StatusBadge } from './workflow-ui'

export function RunProgress({
  source,
  rights,
}: {
  source: WorkflowsSource
  rights: WorkflowRights
}): JSX.Element {
  return (
    <section className="min-h-0 flex-1 overflow-y-auto p-4 md:p-[22px]">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h2 className="type-title font-semibold text-text-strong">Progress</h2>
            <p className="mt-0.5 type-secondary text-pretty text-muted-foreground">
              Every task or session that is following a workflow, and the step it has reached.
            </p>
          </div>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the shared Checkbox is the control */}
          <label className="flex items-center gap-2 type-secondary text-muted-foreground">
            <Checkbox
              checked={source.showHistory}
              onCheckedChange={(checked) => source.setShowHistory(checked === true)}
            />
            Show finished
          </label>
        </div>
        {source.runs.length === 0 ? (
          <EmptyState
            icon={<ListChecks />}
            title={source.showHistory ? 'No workflow has run yet' : 'No workflow is running'}
          >
            One appears here when an agent starts on something that has a workflow.
          </EmptyState>
        ) : (
          <div className="flex flex-col gap-3">
            {source.runs.map((run) => (
              <RunCard key={run.id} run={run} source={source} rights={rights} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

function RunCard({
  run,
  source,
  rights,
}: {
  run: WorkflowRunRow
  source: WorkflowsSource
  rights: WorkflowRights
}): JSX.Element {
  const subject = useWorkflowSubject(run)
  const current = currentStepOf(run)
  const advances = runAdvances(run)
  // The history is a request answer, asked for when shown (POD-6676): it grows,
  // so it is not on the synced run. It is asked again when the run moves.
  const [historyOpen, setHistoryOpen] = useState(false)
  // A moved run carries a new steps list: that re-asks.
  const history = useRunHistory(run.id, historyOpen, run.steps)
  const attribution = history.events ? runAttribution({ history: [...history.events] }) : []
  const workflow = source.workflows.find((row) => row.id === run.workflowId)?.name

  return (
    <article className="rounded-lg border border-border bg-card" data-run-id={run.id}>
      <div className="flex items-start justify-between gap-3 px-3 pt-3">
        <div className="min-w-0">
          <h3 className="truncate type-primary font-medium text-text-strong">
            {subject === LOADING ? (
              <LoadingState inline />
            ) : subject.state === 'present' ? (
              <TargetName kind={run.subjectKind} id={run.subjectId} />
            ) : (
              <OpaqueReference
                id={run.subjectId}
                kind={run.subjectKind === 'issue' ? 'task' : 'session'}
              />
            )}
          </h3>
          <p className="mt-0.5 type-secondary text-muted-foreground">
            {workflow ?? 'A workflow you can’t open'}
            {run.revision ? `, version ${run.revision.version}` : ''} · started{' '}
            {formatTime(run.startedAt)}
          </p>
        </div>
        <StatusBadge status={run.status} />
      </div>

      {run.steps.length === 0 ? (
        <p className="px-3 pt-3 type-secondary text-muted-foreground">
          This workflow has no steps: the agent reports on the whole of it.
        </p>
      ) : (
        <ol className="flex flex-col px-3 pt-2">
          {run.steps.map((step) => {
            const active = step.status === 'active' || step.status === 'blocked'
            return (
              <li key={step.stepId} className="flex items-start gap-2.5 py-1.5">
                <span
                  className={cn(
                    'mt-px flex size-5 flex-none items-center justify-center rounded-full border type-badge tabular-nums',
                    step.status === 'complete'
                      ? 'border-transparent bg-success/12 text-success'
                      : active
                        ? 'border-foreground text-foreground'
                        : 'border-border-strong text-muted-foreground',
                  )}
                >
                  {step.status === 'complete' ? (
                    <Check size={12} aria-label="Done" />
                  ) : (
                    step.position + 1
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span
                      className={cn(
                        'type-primary',
                        active ? 'font-medium text-text-strong' : 'text-foreground',
                      )}
                    >
                      {step.title}
                    </span>
                    <span className="type-secondary text-muted-foreground">
                      {step.assignedSessionId ? (
                        <TargetName kind="session" id={step.assignedSessionId} />
                      ) : step.status === 'complete' || step.status === 'skipped' ? (
                        ''
                      ) : (
                        'Nobody on it yet'
                      )}
                      {step.status === 'blocked' ? ' · blocked' : ''}
                      {step.status === 'skipped' ? 'Skipped' : ''}
                      {step.attempt > 1 ? ` · try ${step.attempt}` : ''}
                    </span>
                  </div>
                  {step.summary && (
                    <p className="type-secondary text-pretty text-muted-foreground">
                      {step.summary}
                    </p>
                  )}
                  {step.warnings.map((warning) => (
                    <p
                      key={warning}
                      className="mt-0.5 flex items-start gap-1.5 type-secondary text-warning"
                    >
                      <TriangleAlert size={12} aria-label="Warning" className="mt-0.5 flex-none" />
                      <span className="min-w-0 text-pretty">{warning}</span>
                    </p>
                  ))}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border px-1.5 py-1.5">
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          {historyOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
          Run history
        </Button>
        {current && (advances.skip || advances.retry) && (
          <div className="flex gap-1.5">
            {advances.skip && (
              <CommandButton
                size="xs"
                variant="ghost"
                command={workflowCommands.skip}
                rights={rights}
                dispatch={source.dispatch}
                input={() => ({
                  runId: run.id,
                  stepId: current.stepId,
                  reason: 'Skipped by operator',
                })}
              />
            )}
            {advances.retry && (
              <CommandButton
                size="xs"
                variant="outline"
                command={workflowCommands.retry}
                rights={rights}
                dispatch={source.dispatch}
                input={() => ({ runId: run.id, stepId: current.stepId })}
              />
            )}
          </div>
        )}
      </div>
      {historyOpen && (
        <div className="px-3 pb-3">
          {history.loading && attribution.length === 0 && (
            <LoadingState inline label="Loading history…" />
          )}
          {history.error && <InlineError>{history.error}</InlineError>}
          {attribution.length > 0 && (
            <ul className="flex flex-col gap-1">
              {attribution.map((row) => (
                <li
                  key={`${row.kind}:${row.at}`}
                  data-attribution={row.kind}
                  className="flex flex-wrap items-baseline gap-x-2 type-secondary text-muted-foreground"
                >
                  <span className="text-foreground">{eventWord(row.kind)}</span>
                  <span>
                    by {row.actorKind}
                    {row.actorId ? ` ${row.actorId}` : ''}
                  </span>
                  {/* THE PAIR. A null human is stated, never filled in. */}
                  <span data-on-behalf-of={row.onBehalfOf ?? ''}>
                    {row.delegated ? `on behalf of ${row.onBehalfOf}` : 'no delegating human'}
                  </span>
                  <span className="ml-auto tabular-nums">{formatTime(row.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  )
}

/** `workflow.step_skipped` as a person says it: "Step skipped". */
function eventWord(kind: string): string {
  const words = kind.replace(/^workflow\./, '').replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
