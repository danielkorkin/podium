import { useRequestClient, useUi } from '@podium/client-core/react'
import { automationClassOf, automationRight } from '@podium/client-graph/automation-form'
import { AutomationHistory } from '@podium/client-graph/automation-history'
import { automationWrites } from '@podium/client-graph/automation-writes'
import { cronSummary, formatTime } from '@podium/client-graph/cron-format'
import { observer } from '@podium/client-graph/react'
import type { AutomationId } from '@podium/model'
import { machinePathBasename } from '@podium/model'
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock,
  FolderGit2,
  Globe,
  Pencil,
  SkipForward,
  Trash2,
} from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useAutomationRunSession } from '@/app/automation-readers'
import { useWorklistPool } from '@/app/store-worklist-pool'
import type { Trpc } from '@/app/trpc'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { EmptyState, InlineError, LoadingState } from '@/components/ui/states'
import { Switch } from '@/components/ui/switch'
import { TargetName } from '@/features/workflows/target-picker'
import { useConfirm } from '@/lib/hooks/use-confirm'
import { issueAgentLabel } from '@/lib/issue-agents'
import { cn } from '@/lib/utils'
import type { Automation, AutomationRun } from './AutomationsView'

/**
 * The rights this card's affordances need, from the SAME predicate the composer
 * evaluates (POD-409) — so an act the principal may not perform is unreachable
 * from the list as well as from the dialog, rather than gated in whichever
 * surface remembered to check.
 *
 * A row that is IN this list is visible by definition: an evicted automation
 * (POD-1077 — visibility revoked without the revision moving) simply leaves the
 * replica, so it leaves the list with no tombstone and no delete affordance to
 * click. There is nothing here to render for it, which is the intended shape.
 *
 * `hasUsableTarget` is true for an existing row: its machine binding was resolved
 * when it was created, the server re-authorizes each fire, and gating the card's
 * enable toggle on a live machine lookup would make a temporarily offline host
 * look like a permissions problem.
 */
function cardRights(a: Automation): {
  edit: ReturnType<typeof automationRight>
  toggle: ReturnType<typeof automationRight>
  remove: ReturnType<typeof automationRight>
} {
  const ctx = {
    systemClass: automationClassOf(a) === 'system',
    owned: true,
    visible: true,
    hasUsableTarget: true,
  }
  return {
    edit: automationRight('edit', ctx),
    toggle: automationRight(a.enabled ? 'disable' : 'enable', ctx),
    remove: automationRight('delete', ctx),
  }
}

/** Where the automation's session spawns: a repo, or the home directory. */
function targetLabel(a: Automation): ReactNode {
  if (a.targetSessionId) return <TargetName kind="session" id={a.targetSessionId} />
  return a.repoPath ? machinePathBasename(a.repoPath) : 'Home folder, no project'
}

const OUTCOME_LABELS: Record<AutomationRun['outcome'], string> = {
  spawned: 'Spawned a session',
  missed: 'Missed',
  skipped_overlap: 'Skipped — previous run still going',
  error: 'Failed',
}

/**
 * The Scheduled surface (#470) — real cron automations: the list is
 * the server's, create/toggle/delete persist, and expanding a card shows the actual
 * `automation_runs` rows (including the fires that deliberately did nothing), with
 * the spawned session linked. A collapsed card reads no runs; an expanded one asks
 * for its newest window (POD-5835). The prototype's SEED_AUTOMATIONS/MOCK_RUNS are gone —
 * the fake "Pruned 3 worktrees" history read as real telemetry, which it never was.
 */
export function ScheduledSection({
  trpc,
  automations,
  loading = false,
  error,
  onEdit,
  onCreate,
  onError,
}: {
  trpc: Trpc
  automations: Automation[]
  loading?: boolean
  error: string
  onEdit: (automation: Automation) => void
  onCreate: () => void
  onError: (message: string) => void
}): JSX.Element {
  const confirm = useConfirm()
  const [busyId, setBusyId] = useState<string | null>(null)

  const mutate = (id: AutomationId, run: () => Promise<unknown>): void => {
    setBusyId(id)
    run()
      .then(() => onError(''))
      .catch((e) => onError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusyId(null))
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <h3 className="flex items-center gap-1.5 type-primary font-medium text-text-strong">
          <Clock size={14} aria-hidden="true" className="text-muted-foreground" /> Scheduled
        </h3>
        <p className="type-secondary text-pretty text-muted-foreground">
          An agent starts at the time you pick, once or again and again.
        </p>
      </div>

      {error && <InlineError>{error}</InlineError>}

      {loading ? (
        <LoadingState size="sm" label="Loading scheduled automations…" />
      ) : automations.length === 0 ? (
        <EmptyState
          size="sm"
          icon={<CalendarClock />}
          title="No scheduled automations yet."
          className="rounded-lg border border-border"
          action={
            <Button type="button" size="sm" variant="outline" onClick={onCreate}>
              Schedule one
            </Button>
          }
        >
          For example: run all tests every night and file a task for each failure.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-2">
          {automations.map((a) => (
            <AutomationCard
              key={a.id}
              automation={a}
              busy={busyId === a.id}
              onEdit={() => onEdit(a)}
              onToggle={(enabled) =>
                mutate(a.id, () => automationWrites(trpc).setEnabled.mutate({ id: a.id, enabled }))
              }
              onRemove={async () => {
                const sure = await confirm({
                  title: `Delete “${a.name}”?`,
                  description: 'It won’t run again. Sessions it already started stay.',
                  confirmLabel: 'Delete',
                  destructive: true,
                })
                if (sure) mutate(a.id, () => automationWrites(trpc).remove.mutate({ id: a.id }))
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

const AutomationCard = observer(function AutomationCard({
  automation: a,
  busy,
  onEdit,
  onToggle,
  onRemove,
}: {
  automation: Automation
  busy: boolean
  onEdit: () => void
  onToggle: (enabled: boolean) => void
  onRemove: () => void
}): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const rights = cardRights(a)
  const completedOneOff = a.scheduleKind === 'once' && a.lastRunAt !== null
  const scheduleSummary =
    a.scheduleKind === 'once' ? `One time at ${formatTime(a.runAt)}` : cronSummary(a.cron)
  const statusSummary = completedOneOff
    ? `Completed: ${formatTime(a.lastRunAt)}`
    : a.enabled
      ? `Next run: ${formatTime(a.nextRunAt)}`
      : 'Off'
  const modeSummary = a.targetSessionId
    ? 'Wake targeted session'
    : a.sessionMode === 'resume'
      ? 'Resume previous session'
      : a.scheduleKind === 'once'
        ? 'Fresh session'
        : 'Fresh session per run'
  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <IconButton
          size="xs"
          className="-ml-1 text-muted-foreground"
          label={`${expanded ? 'Collapse' : 'Expand'} ${a.name} runs`}
          hint={expanded ? 'Hide runs' : 'Show runs'}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? (
            <ChevronDown size={14} aria-hidden="true" />
          ) : (
            <ChevronRight size={14} aria-hidden="true" />
          )}
        </IconButton>
        <span
          className={cn(
            'flex size-8 flex-none items-center justify-center rounded-md bg-wash',
            a.enabled ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {a.repoPath ? (
            <FolderGit2 size={16} aria-hidden="true" />
          ) : (
            <Globe size={16} aria-hidden="true" />
          )}
        </span>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: convenience click target; the chevron button is the accessible control */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users get the chevron button (aria-expanded), which this only duplicates for the mouse */}
        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => setExpanded((v) => !v)}>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'truncate type-primary font-medium',
                a.enabled ? 'text-text-strong' : 'text-muted-foreground',
              )}
            >
              {a.name}
            </span>
            <Badge variant="outline" size="sm">
              {a.scheduleKind === 'once' ? 'One-off' : 'Recurring'}
            </Badge>
          </div>
          <div className="truncate type-secondary text-muted-foreground">
            {scheduleSummary} · {targetLabel(a)}
          </div>
          <div className="truncate type-secondary text-text-dim">
            {statusSummary} · {issueAgentLabel(a.agentKind)}
            {a.model !== 'auto' ? ` · ${a.model}` : ''} · {modeSummary}
          </div>
        </div>
        <Switch
          checked={a.enabled}
          disabled={busy || completedOneOff || !rights.toggle.allowed}
          onCheckedChange={onToggle}
          aria-label={`${a.enabled ? 'Disable' : 'Enable'} ${a.name}`}
        />
        <div className="flex flex-none items-center gap-0.5 text-muted-foreground">
          <IconButton
            label={`Edit ${a.name}`}
            hint={rights.edit.allowed ? 'Edit' : rights.edit.message}
            disabled={busy || !rights.edit.allowed}
            onClick={onEdit}
          >
            <Pencil size={14} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={`Delete ${a.name}`}
            hint={rights.remove.allowed ? 'Delete' : rights.remove.message}
            disabled={busy || !rights.remove.allowed}
            onClick={onRemove}
          >
            <Trash2 size={14} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {expanded && <RunHistory automation={a} />}
    </div>
  )
})

/** The open history section: it owns its request, dropped when it collapses. */
const RunHistory = observer(function RunHistory({
  automation,
}: {
  automation: Automation
}): JSX.Element {
  const trpc = useRequestClient<Trpc>()
  const pool = useWorklistPool()
  const history = useMemo(
    () => new AutomationHistory(automation.id, (input) => trpc.automations.runs.query(input), pool),
    [automation.id, trpc, pool],
  )
  useEffect(() => () => history.close(), [history])
  // A fire moves lastRunAt: ask again so the new run enters the window.
  useEffect(() => {
    void history.refresh()
  }, [history, automation.lastRunAt])
  const runs = history.runs
  const lastRun = runs[0]
  return (
    <div className="border-border border-t px-3 py-2">
      <div className="mb-1 type-secondary font-medium text-foreground">Recent runs</div>
      {history.error ? (
        <InlineError onRetry={() => void history.refresh()} className="py-1">
          {history.error}
        </InlineError>
      ) : history.pending && runs.length === 0 ? (
        <LoadingState inline label="Loading runs…" className="py-1" />
      ) : runs.length === 0 ? (
        <div className="py-1 type-secondary text-muted-foreground">No runs yet</div>
      ) : (
        <ul className="flex flex-col">
          {runs.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </ul>
      )}
      {lastRun?.detail && (
        <p className="mt-1 type-secondary text-pretty text-muted-foreground">{lastRun.detail}</p>
      )}
    </div>
  )
})

/** One run: what happened, when, and — for a spawn — the session it produced. */
const RunRow = observer(function RunRow({ run }: { run: AutomationRun }): JSX.Element {
  const navigateToSession = useUi().navigateToSession
  // Only a session that still exists can be opened — a deleted one leaves the run
  // row intact (the history is the truth about what happened, not about what lives).
  const session = useAutomationRunSession(run.sessionId ?? undefined)

  const open = (): void => {
    if (session) navigateToSession(session.sessionId)
  }

  return (
    <li className="flex items-center gap-2 py-1 type-secondary">
      <RunOutcomeIcon outcome={run.outcome} />
      <span className="w-28 flex-none text-muted-foreground">{formatTime(run.firedAt)}</span>
      <span className="min-w-0 flex-1 truncate text-foreground">{OUTCOME_LABELS[run.outcome]}</span>
      {session && (
        <Button type="button" size="xs" variant="ghost" className="flex-none" onClick={open}>
          Open session
        </Button>
      )}
    </li>
  )
})

function RunOutcomeIcon({ outcome }: { outcome: AutomationRun['outcome'] }): JSX.Element {
  if (outcome === 'spawned')
    return <CircleCheck size={14} aria-label="Spawned" className="flex-none text-success" />
  if (outcome === 'error')
    return <CircleX size={14} aria-label="Failed" className="flex-none text-destructive" />
  return (
    <SkipForward
      size={14}
      aria-label={outcome === 'missed' ? 'Missed' : 'Skipped'}
      className="flex-none text-muted-foreground"
    />
  )
}
