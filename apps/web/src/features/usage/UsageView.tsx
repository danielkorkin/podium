import { useRequestClient } from '@podium/client-core/react'
import {
  formatHour,
  formatShare,
  formatTick,
  formatTokens,
  formatUsageDateRange,
  formatUsd,
  formatUsdTick,
  formatWindowSpan,
  niceAxisMax,
  type UsageSummaryView,
  usageSummary,
} from '@podium/client-core/values'
import { ChartColumn } from 'lucide-react'
import { type CSSProperties, type JSX, useMemo, useState } from 'react'
import { AppSheet } from '@/app/AppSheet'
import type { Trpc } from '@/app/trpc'
import { Hint } from '@/components/ui/hint'
import { SegmentedControl } from '@/components/ui/segmented'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { QuotaLedger } from './QuotaLedger'
import { Unfilled } from './Unfilled'
import { UsageAllTime } from './UsageAllTime'
import { UsageExport, type UsageRange } from './UsageExport'
import {
  UsageComposition,
  UsageModels,
  UsageProvenance,
  UsageProviders,
  UsageReadouts,
} from './UsageSections'
import { UsageTasks } from './UsageTasks'
import { type QuotaLedgerFeed, useQuotaLedger } from './useQuotaLedger'
import { type TaskCostsFeed, useTaskCosts } from './useTaskCosts'
import { formatClock, type UsageFeed, useArrived, useUsageFeed } from './useUsageFeed'
import { useUsageHistory } from './useUsageHistory'

/**
 * Usage & analytics — what the machine's agents spent, at hour resolution.
 *
 * A UTILITY, NOT A MODE (POD-365): it opens as an inset sheet over the live
 * shell rather than replacing the window, and its regions stretch to the sheet
 * so the content never stops halfway down an empty frame.
 *
 * IT LEADS WITH COST (POD-596). Tokens are the raw material; the reason to open
 * this sheet is what the week would have cost off-subscription, so the dollar
 * figure is the readout and its active-day rate supplies the reading beneath
 * it. The old sheet
 * answered "how many tokens" three times — window, chart and table — and "where
 * did it go" only once, badly.
 *
 * THE TRACE (POD-596). The chart is one column per HOUR across the whole seven
 * days, not one bar per day. Seven bars answered which day was biggest and
 * nothing else; 168 columns show the shape of the week — the overnight runs, the
 * gaps where nothing ran, the hour a fleet went wide — which is the thing a
 * person running agents around the clock actually wants to see. Day totals move
 * to the axis labels, so the question the old chart answered is still answered.
 *
 * LOADING IS A SHAPE, NOT A SENTENCE (POD-394). A centred "Loading usage…" made
 * a fit-height sheet open at the height of one line and snap to full size when
 * the buckets landed — a page assembling itself in front of you. The instrument
 * is drawn in full from the first frame, and only its READINGS are missing:
 * everything known before the fetch (the window label, the gridlines, the
 * seven day columns and their labels, the composition rows, the table header,
 * the footnote) is real, and the unknown figures show as unfilled slots.
 * Reopening the sheet skips even that — see useUsageFeed.
 */
export function UsageView({ onClose }: { onClose: () => void }): JSX.Element {
  const [range, setRange] = useState<UsageRange>('week')
  const trpc = useRequestClient<Trpc>()
  const feed = useUsageFeed()
  const history = useUsageHistory(trpc, range === 'all')
  const ledger = useQuotaLedger(trpc)
  const tasks = useTaskCosts(trpc)
  const cold = feed.buckets === null
  const arrived = useArrived(!cold)
  // One pass over the buckets per reading (and per hour, which the windows are
  // cut on), not per rerender: the sheet's other readers rerender it too.
  const hourKey = Math.floor(Date.now() / 3_600_000)
  // biome-ignore lint/correctness/useExhaustiveDependencies: hourKey re-cuts the windows
  const summary = useMemo(
    () => usageSummary(feed.buckets ?? [], Date.now()),
    [feed.buckets, hourKey],
  )
  const buckets = range === 'all' ? history.buckets : feed.buckets

  return (
    <AppSheet
      label="Usage & analytics"
      title="Usage & analytics"
      testId="usage-sheet"
      // One screen of figures, so the sheet ends where they do rather than
      // stretching them to the frame.
      className="app-sheet-fit"
      toolbar={
        <span className="usage-toolbar">
          <span className="usage-window-span">
            {range === 'all' ? (
              history.view ? (
                formatUsageDateRange(history.view.days)
              ) : history.failed ? null : (
                <Unfilled ch={22} />
              )
            ) : cold ? (
              <Unfilled ch={22} />
            ) : (
              formatWindowSpan(summary.days)
            )}
          </span>
          {range === 'all' ? (
            <UsageStamp failed={history.failed} fetchedAt={history.fetchedAt} />
          ) : (
            <UsageStamp failed={feed.failed} fetchedAt={feed.fetchedAt} />
          )}
          <SegmentedControl
            size="sm"
            label="Usage range"
            value={range}
            onValueChange={setRange}
            options={[
              { value: 'week', label: '7 days' },
              { value: 'all', label: 'All time' },
            ]}
          />
          <UsageExport buckets={buckets} range={range} />
        </span>
      }
      onClose={onClose}
    >
      {range === 'all' ? (
        <UsageAllTime history={history} tasks={tasks} />
      ) : cold && feed.failed ? (
        <UsageUnreachable />
      ) : feed.buckets?.length === 0 ? (
        /* THIS BRANCH MUST NOT CONSULT THE LEDGER. It is decided on the first
           paint, when the ledger read is still in flight — so a condition
           involving it reads "no strips" from a null answer, paints this message,
           and then swaps to the full body a poll later. That is exactly the
           resize-on-arrival the sheet promises not to do. The ledger renders
           inside the empty state instead, so an operator who did not code this
           week still sees their window history rather than losing it to a message
           about tokens. */
        <div className="usage-body usage-body-empty">
          <EmptyState icon={<ChartColumn />} title="No token usage recorded yet.">
            Costs appear here after an agent’s first reply.
          </EmptyState>
          <QuotaLedger ledger={ledger.ledger} cold={ledger.ledger === null} feed={ledger} />
        </div>
      ) : (
        <UsageBody
          feed={feed}
          ledger={ledger}
          tasks={tasks}
          summary={summary}
          cold={cold}
          arrived={arrived}
        />
      )}
    </AppSheet>
  )
}

/**
 * Visible ONLY when what is on screen is not current. Serving figures from cache
 * is honest only if the sheet admits when they went stale; a permanent
 * "updated 14:32" would just be a clock in the corner the eye checks first.
 */
function UsageStamp({
  failed,
  fetchedAt,
}: {
  failed: boolean
  fetchedAt: number | null
}): JSX.Element | null {
  if (!failed || fetchedAt === null) return null
  return (
    <Hint label="Couldn’t get new figures, so these are the last ones. Podium keeps trying.">
      <span className="usage-stamp">Last read {formatClock(fetchedAt)}</span>
    </Hint>
  )
}

/** Cold and unreachable — the one state with nothing truthful to draw. */
/** Usage is pushed (POD-5798): there is nothing to retry, it appears when the machine answers. */
function UsageUnreachable(): JSX.Element {
  return (
    <ErrorState title="Couldn’t read usage" className="flex-1">
      Podium on this machine isn’t answering. The figures appear here as soon as it does.
    </ErrorState>
  )
}

function UsageBody({
  feed,
  ledger,
  tasks,
  summary,
  cold,
  arrived,
}: {
  feed: UsageFeed
  ledger: QuotaLedgerFeed
  tasks: TaskCostsFeed
  summary: UsageSummaryView
  cold: boolean
  arrived: boolean
}): JSX.Element {
  // The cold pass runs the REAL component over an empty dataset rather than a
  // bespoke skeleton: same readouts, same plot grid, same seven day columns,
  // same composition rows, same table. The layout it holds IS the layout that
  // lands, so there is no second geometry to keep in step with this one — and
  // nothing moves when the answer arrives except the values themselves.
  return (
    <div
      className="usage-body"
      data-cold={cold || undefined}
      data-arrive={arrived || undefined}
      data-waiting={feed.waiting || undefined}
      aria-busy={cold || undefined}
    >
      {/* A refresh earns a hairline only once it has been slow enough to be
          worth admitting (PENDING_REVEAL_MS). It stands still: only an agent
          at work moves. */}
      {feed.waiting && <div className="usage-refreshing" aria-hidden="true" />}
      {cold && <span className="sr-only">Loading usage…</span>}
      {/* THE FIGURES SCROLL; THE FRAME DOES NOT (POD-755). The sheet ends where
          its content ends and caps at the window (`app-sheet-fit`), so on a
          short display the last region was simply cut off — `.app-sheet-body`
          clips and nothing inside it could scroll, which left the model table
          unreachable rather than merely below the fold. One scroller, holding
          the content regions only: the provenance bar is the frame's bottom
          edge and stays put, the way the sheet's own header does. */}
      <div className="usage-scroll">
        <UsageReadouts
          label="Last 7 days"
          costUsd={summary.week.estCostUsd}
          whole="the week's whole bill"
          readings={[
            { label: 'Days ran', value: `${summary.activeDayCount} of 7`, ch: 4 },
            {
              label: 'Per active day',
              value:
                summary.costPerActiveDayUsd === null ? '—' : formatUsd(summary.costPerActiveDayUsd),
              ch: 5,
            },
            { label: 'Last 5 hours', value: formatUsd(summary.fiveHour.estCostUsd), ch: 5 },
          ]}
          summary={summary}
          cold={cold}
        />
        <UsageProviders summary={summary} cold={cold} />
        {/* Provider is the coarse grouping of the window total and task is the
            next one down, so they sit together and both sit above the trace —
            which answers WHEN, and between them would split one question in
            two. */}
        <UsageTasks feed={tasks} cold={tasks.rows === null} />
        <UsageTrace summary={summary} cold={cold} arrived={arrived} />
        <UsageComposition hint="share of the 7-day window" summary={summary} cold={cold} />
        <UsageModels hint="7 days, ranked by cost" summary={summary} cold={cold} />
        <QuotaLedger ledger={ledger.ledger} cold={ledger.ledger === null} feed={ledger} />
      </div>
      <UsageProvenance
        summary={summary}
        cold={cold}
        facts={[
          { label: 'Attribution', value: attribution(summary, tasks), wide: false, ch: 26 },
          { label: 'Refreshed', value: 'Every 90s while open', wide: false, ch: 18 },
        ]}
      />
    </div>
  )
}

/**
 * HOW MUCH OF THIS WINDOW MAPS TO A TASK — stated ONCE, here, and MEASURED.
 *
 * Never a constant. The share moves: it is a function of how many Codex rollouts
 * the registry has linked, which changes with every harvest, and a figure frozen
 * into the copy would go on asserting last month's completeness. It is also the
 * only place the by-task section's gap is admitted, which is why that section
 * carries no second hedge of its own.
 *
 * Both halves must be the WINDOW's, or the cell divides two different things and
 * prints something over 100%.
 */
function attribution(summary: UsageSummaryView, tasks: TaskCostsFeed): string | null {
  if (tasks.rows === null) return null
  const attributed = tasks.rows.reduce((n, row) => n + row.windowCostUsd, 0)
  const total = summary.week.estCostUsd
  if (total <= 0) return 'Nothing spent in this window to attribute.'
  return `${formatShare(Math.min(attributed, total), total)} of this window maps to a task`
}

/**
 * The week at hour resolution: seven equal day columns of 24 slots each.
 *
 * An hour that ran nothing draws NOTHING — the gap is the reading, and a
 * baseline stub in every empty slot would turn 104 quiet hours into a solid
 * floor the eye reads as data. An hour that ran a little draws a 1.5% minimum so
 * it cannot vanish into the axis. Hours still ahead of the clock are marked
 * separately from empty ones: today's tail has not happened, which is not the
 * same claim as nothing having run.
 */
function UsageTrace({
  summary,
  cold,
  arrived,
}: {
  summary: UsageSummaryView
  cold: boolean
  arrived: boolean
}): JSX.Element {
  const [measure, setMeasure] = useState<'cost' | 'tokens'>('cost')
  const valueOfHour = (hour: { totalTokens: number; estCostUsd: number }): number =>
    measure === 'cost' ? hour.estCostUsd : hour.totalTokens
  const valueOfDay = (day: { totalTokens: number; estCostUsd: number }): number =>
    measure === 'cost' ? day.estCostUsd : day.totalTokens
  const formatMeasure = measure === 'cost' ? formatUsd : formatTokens
  const formatMeasureTick = measure === 'cost' ? formatUsdTick : formatTick
  const peak = summary.days
    .flatMap((day) =>
      day.hours.map((hour) => ({ ...hour, day: day.label, value: valueOfHour(hour) })),
    )
    .reduce<{ value: number; startMs: number; day: string } | null>(
      (best, hour) => (hour.value > (best?.value ?? 0) ? hour : best),
      null,
    )
  const axisMax = niceAxisMax(peak?.value ?? 0)
  // Three lines, not five. A trace needs enough grid to read a value off and no
  // more; denser than this is chart junk competing with the data.
  const ticks = [0, axisMax / 2, axisMax]

  return (
    <figure className="usage-figure">
      <figcaption className="usage-figure-caption">
        <span className="usage-figure-title">
          {measure === 'cost' ? 'Cost per hour' : 'Tokens per hour'}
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
        {/* The peak reads out beside the caption rather than as a label pinned
            over its own column: at 168 columns a direct label is 6px wide and
            collides with its neighbours the moment the busiest hour is not at
            the edge. */}
        <span className="usage-figure-peak">
          {cold ? (
            <Unfilled ch={16} />
          ) : peak && peak.value > 0 ? (
            <>
              peak {formatMeasure(peak.value)} · {peak.day} {formatHour(peak.startMs)}
            </>
          ) : null}
        </span>
      </figcaption>
      <div className="usage-plot">
        {/* The scale. aria-hidden because the model table below carries the same
            numbers to a screen reader in a form it can actually read. */}
        <div className="usage-axis" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="usage-axis-tick" style={{ bottom: `${(t / axisMax) * 100}%` }}>
              {/* The gridlines are geometry and hold from the first frame; the
                  numbers ON them are not known until the peak is, and an axis
                  labelled off an empty dataset would read 1 / 0.5 / 0. */}
              {cold ? <Unfilled ch={3.5} /> : formatMeasureTick(t)}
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
          {summary.days.map((day, di) => (
            <div key={day.day} className="usage-trace-day">
              {day.hours.map((h) => {
                const value = valueOfHour(h)
                if (h.future) return <span key={h.startMs} className="usage-hour" data-future />
                if (value === 0) return <span key={h.startMs} className="usage-hour" />
                return (
                  <span
                    key={h.startMs}
                    className="usage-hour"
                    data-on=""
                    style={
                      {
                        // The bar is the column's ::after, so its height and its
                        // stagger arrive as custom properties rather than as
                        // inline height — a pseudo-element cannot be styled
                        // inline, and the full-height column is what makes a
                        // 4px-wide mark hoverable.
                        '--h': `${Math.max(1.5, (value / axisMax) * 100)}%`,
                        // The sweep runs left to right, the way the axis is read,
                        // one step per DAY rather than per hour: 168 staggered
                        // columns would take three seconds to finish, and a chart
                        // still assembling itself after the numbers are readable
                        // is choreography, not an answer arriving.
                        '--delay': arrived ? `${di * 45}ms` : '0ms',
                      } as CSSProperties
                    }
                    title={`${day.label} ${formatHour(h.startMs)} · ${formatTokens(h.totalTokens)} tokens · ${formatUsd(h.estCostUsd)}`}
                  />
                )
              })}
            </div>
          ))}
        </div>
        <div className="usage-trace-days" aria-hidden="true">
          {summary.days.map((day) => (
            <div key={day.day} className="usage-trace-day-label">
              <span className="usage-day-name">{day.label}</span>
              {/* The day total, kept from the chart this replaced: the trace
                  shows the shape of a day, and this is the one number about it
                  the shape cannot be read off precisely. */}
              <span className="usage-day-total">
                {cold ? (
                  <Unfilled ch={4} />
                ) : valueOfDay(day) > 0 ? (
                  formatMeasure(valueOfDay(day))
                ) : (
                  '—'
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
    </figure>
  )
}
