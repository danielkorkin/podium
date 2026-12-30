import {
  formatCount,
  formatTick,
  formatTokens,
  formatUsageDate,
  formatUsd,
  formatUsdTick,
  niceAxisMax,
  type UsageHistoryView,
  usageHistory,
  usageHistoryColumns,
} from '@podium/client-core/values'
import { ChartColumn } from 'lucide-react'
import { type CSSProperties, type JSX, useState } from 'react'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { Unfilled } from './Unfilled'
import {
  UsageComposition,
  UsageModels,
  UsageProvenance,
  UsageProviders,
  UsageReadouts,
} from './UsageSections'
import { UsageTasks } from './UsageTasks'
import type { TaskCostsFeed } from './useTaskCosts'
import type { UsageHistoryFeed } from './useUsageHistory'

const EMPTY = usageHistory([], 0)

/**
 * The sheet over everything the machine still has transcripts for. Same regions
 * and same order as the week; the trace steps up from hours to days, and the
 * reset ledger stays with the week, whose limits it explains.
 */
export function UsageAllTime({
  history,
  tasks,
}: {
  history: UsageHistoryFeed
  tasks: TaskCostsFeed
}): JSX.Element {
  const cold = history.view === null
  if (cold && history.failed)
    return (
      <ErrorState title="Couldn’t read all-time usage" className="flex-1" onRetry={history.retry}>
        {history.error}
      </ErrorState>
    )
  if (history.view && history.view.days.length === 0)
    return (
      <div className="usage-body usage-body-empty">
        <EmptyState icon={<ChartColumn />} title="No token usage recorded yet.">
          Costs appear here after an agent’s first reply.
        </EmptyState>
      </div>
    )
  const view = history.view ?? EMPTY
  const first = view.days[0]?.startMs
  return (
    <div className="usage-body" data-cold={cold || undefined} aria-busy={cold || undefined}>
      {cold && <span className="sr-only">Reading every transcript on this machine…</span>}
      <div className="usage-scroll">
        <UsageReadouts
          label="All time"
          costUsd={view.total.estCostUsd}
          whole="the whole bill"
          readings={[
            {
              label: 'Days ran',
              value: `${formatCount(view.activeDayCount)} of ${formatCount(view.days.length)}`,
              ch: 7,
            },
            {
              label: 'Per active day',
              value: view.costPerActiveDayUsd === null ? '—' : formatUsd(view.costPerActiveDayUsd),
              ch: 5,
            },
            { label: 'Tokens', value: formatTokens(view.total.totalTokens), ch: 5 },
          ]}
          summary={view}
          cold={cold}
        />
        <UsageProviders summary={view} cold={cold} />
        <UsageTasks feed={tasks} cold={tasks.rows === null} allTime />
        <UsageDays view={view} cold={cold} />
        <UsageComposition hint="share of all time" summary={view} cold={cold} />
        <UsageModels hint="all time, ranked by cost" summary={view} cold={cold} />
      </div>
      <UsageProvenance
        summary={view}
        cold={cold}
        facts={[
          {
            label: 'Reaches back to',
            // Harnesses delete old transcripts, so "all time" has an edge and says where.
            value:
              first === undefined
                ? null
                : `${formatUsageDate(first, true)}, the oldest transcript still on this machine`,
            wide: false,
            ch: 26,
          },
        ]}
      />
    </div>
  )
}

/** One column a day, or a week once there are too many days to tell apart. */
function UsageDays({ view, cold }: { view: UsageHistoryView; cold: boolean }): JSX.Element {
  const [measure, setMeasure] = useState<'cost' | 'tokens'>('cost')
  const { step, columns } = usageHistoryColumns(view.days)
  const measured = (day: { totalTokens: number; estCostUsd: number }): number =>
    measure === 'cost' ? day.estCostUsd : day.totalTokens
  const format = measure === 'cost' ? formatUsd : formatTokens
  const formatMark = measure === 'cost' ? formatUsdTick : formatTick
  const peak = columns.reduce<(typeof columns)[number] | null>(
    (best, day) => (measured(day) > (best ? measured(best) : 0) ? day : best),
    null,
  )
  const axisMax = niceAxisMax(peak ? measured(peak) : 0)
  const ticks = [0, axisMax / 2, axisMax]
  const crossesYear =
    columns.length > 0 &&
    new Date(columns[0]!.startMs).getFullYear() !== new Date(columns.at(-1)!.startMs).getFullYear()
  const dateOf = (startMs: number): string =>
    `${step === 'week' ? 'Week of ' : ''}${formatUsageDate(startMs, crossesYear)}`
  const marks = [
    ...new Set([0, Math.floor((columns.length - 1) / 2), columns.length - 1].filter((i) => i >= 0)),
  ]

  return (
    <figure className="usage-figure">
      <figcaption className="usage-figure-caption">
        <span className="usage-figure-title">
          {measure === 'cost' ? 'Cost' : 'Tokens'} per {step}
        </span>
        <SegmentedControl
          size="sm"
          label="Trace measure"
          value={measure}
          onValueChange={setMeasure}
          options={[
            { value: 'cost', label: 'Cost' },
            { value: 'tokens', label: 'Tokens' },
          ]}
        />
        <span className="usage-figure-peak">
          {cold ? (
            <Unfilled ch={16} />
          ) : peak ? (
            <>
              peak {format(measured(peak))} · {dateOf(peak.startMs)}
            </>
          ) : null}
        </span>
      </figcaption>
      <div className="usage-plot">
        <div className="usage-axis" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="usage-axis-tick" style={{ bottom: `${(t / axisMax) * 100}%` }}>
              {cold ? <Unfilled ch={3.5} /> : formatMark(t)}
            </span>
          ))}
        </div>
        <div className="usage-trace">
          {ticks.map((t) => (
            <span
              key={t}
              className="usage-gridline"
              style={{ bottom: `${(t / axisMax) * 100}%` }}
              aria-hidden="true"
            />
          ))}
          <div className="usage-trace-day">
            {columns.map((day) => {
              const value = measured(day)
              if (value === 0) return <span key={day.startMs} className="usage-hour" />
              return (
                <span
                  key={day.startMs}
                  className="usage-hour"
                  data-on=""
                  style={{ '--h': `${Math.max(1.5, (value / axisMax) * 100)}%` } as CSSProperties}
                  title={`${dateOf(day.startMs)} · ${formatTokens(day.totalTokens)} tokens · ${formatUsd(day.estCostUsd)}`}
                />
              )
            })}
          </div>
        </div>
        <div className="usage-trace-days usage-trace-ends" aria-hidden="true">
          {cold ? (
            <Unfilled ch={6} />
          ) : (
            marks.map((i) => (
              <span key={i} className="usage-day-name">
                {formatUsageDate(columns[i]!.startMs, crossesYear)}
              </span>
            ))
          )}
        </div>
      </div>
    </figure>
  )
}
