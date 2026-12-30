import {
  formatCostWeightRatio,
  formatCount,
  formatShare,
  formatTokens,
  formatUsd,
  USAGE_PROVIDER_LABEL,
  type UsageBreakdown,
} from '@podium/client-core/values'
import type { JSX } from 'react'
import { Unfilled } from './Unfilled'

/** The regions of the usage sheet that read the same for any range. */

/**
 * The masthead: one answer, the three readings that size it, one counterfactual.
 *
 * IT IS ONE ROW OF READOUTS, WIDEST FIRST (POD-755). The three supporting rates
 * used to run together in a single dot-separated sentence under the figure —
 * "$974 per active day · 7 of 7 days ran · $387 in the last 5 hours" — which is
 * three separate readings punctuated as prose, in the one region of the sheet
 * that had two thirds of its width empty beside it. They are now cells in a
 * hairline-divided group at the band's right edge, mirroring the figure's own
 * label-over-value structure: the eyebrow IS the leftmost cell's label, so the
 * whole band reads as one instrument whose first reading happens to be 24px.
 * The group is a divided object rather than three loose numbers for the reason
 * the command bar's instrument well is one object — evenly spaced figures on a
 * surface read as a website's account row (DESIGN.md, The Wells).
 *
 * They narrow left to right: the week ran seven days, at this much a day, and
 * this much in the last five hours. The last cell's figures right-align with the
 * provider costs and the ratio column below them, so the sheet has one right
 * edge rather than one per region.
 *
 * ONE HEDGE, NOT THREE. The figure carried a superscript star whose footnote sat
 * directly beneath it — an asterisk earns its keep when the note is somewhere
 * else on the surface, and mine was the very next line — while the eyebrow above
 * said API-EQUIVALENT and the provenance bar said list price a third time. The
 * star and the word "API" come out of the caveat; what stays is the one claim
 * nothing else on the sheet makes: this is not what you were billed.
 */
export function UsageReadouts({
  label,
  costUsd,
  readings,
  whole,
  summary,
  cold,
}: {
  /** The range the figure covers, as its eyebrow. */
  label: string
  costUsd: number
  readings: readonly { label: string; value: string; ch: number }[]
  /** What the saving is measured against: "the week's whole bill". */
  whole: string
  summary: UsageBreakdown
  cold: boolean
}): JSX.Element {
  const cacheMultiple =
    summary.cacheSavingsMultiple === null
      ? null
      : summary.cacheSavingsMultiple.toFixed(1).replace(/\.0$/, '')
  return (
    <div className="usage-summary">
      <div className="usage-masthead">
        <div className="usage-answer">
          <div className="usage-window-label">{label} · API-equivalent</div>
          <div className="usage-window-value">
            {cold ? <Unfilled ch={6} /> : formatUsd(costUsd)}
          </div>
        </div>
        <div className="usage-readings">
          {readings.map((reading) => (
            <div key={reading.label} className="usage-reading">
              <span className="usage-reading-label">{reading.label}</span>
              <span className="usage-reading-value">
                {cold ? <Unfilled ch={reading.ch} /> : reading.value}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="usage-window-caveat">
        at list price for the same tokens — not what you were billed
      </div>
      {(cold || summary.cacheSavingsUsd > 0) && (
        <div className="usage-cache-saving">
          {cold ? (
            <Unfilled ch={76} />
          ) : (
            <>
              Cache reads bill at 10% of input —{' '}
              <strong>{formatUsd(summary.cacheSavingsUsd)} less</strong> than the same tokens
              uncached{cacheMultiple === null ? '.' : `, ${cacheMultiple}x ${whole}.`}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Provider is the first useful grouping above individual model ids. */
export function UsageProviders({
  summary,
  cold,
}: {
  summary: UsageBreakdown
  cold: boolean
}): JSX.Element {
  const totalCost = summary.providers.reduce((total, provider) => total + provider.estCostUsd, 0)
  const placeholders = [0, 1]

  return (
    <section className="usage-section usage-providers">
      <h3 className="usage-section-head">
        Where it went
        <span className="usage-section-hint">by provider</span>
      </h3>
      <div className="usage-provider-list">
        {cold
          ? placeholders.map((row) => (
              <div key={row} className="usage-provider-row">
                <span className="usage-provider-name">
                  <Unfilled ch={8} />
                </span>
                <ShareTrack pct={0} cold />
                <span className="usage-provider-cost">
                  <Unfilled ch={6} />
                </span>
                <span className="usage-provider-sub">
                  <Unfilled ch={34} />
                </span>
              </div>
            ))
          : summary.providers.map((provider) => {
              const pct = totalCost > 0 ? (provider.estCostUsd / totalCost) * 100 : 0
              return (
                <div key={provider.provider} className="usage-provider-row">
                  <span className="usage-provider-name">
                    {USAGE_PROVIDER_LABEL[provider.provider]}
                  </span>
                  <ShareTrack pct={pct} cold={false} />
                  <span className="usage-provider-cost">{formatUsd(provider.estCostUsd)}</span>
                  <span className="usage-provider-sub">
                    {formatShare(provider.estCostUsd, totalCost)} of cost ·{' '}
                    {formatTokens(provider.totalTokens)} tokens · {formatCount(provider.messages)}{' '}
                    replies
                  </span>
                </div>
              )
            })}
      </div>
      {!cold && summary.providers.some((provider) => provider.provider === 'xai') && (
        <p className="usage-grok-note">Grok uses last session size, not each reply.</p>
      )}
    </section>
  )
}

/**
 * Where the tokens went, and where the MONEY went — the same four billing
 * classes measured twice, as two small multiples on one 0–100% scale.
 *
 * This is the sheet's one genuinely non-obvious reading, and it only exists as a
 * comparison: cache reads are the overwhelming majority of an agent fleet's
 * tokens and a much smaller share of its bill, while output is a rounding error
 * in tokens and a large share of the cost. One stacked rail would have said none
 * of that — at these proportions three of its four segments are slivers.
 *
 * THE ROWS ARE ORDERED BY WHAT A TOKEN IN THEM COSTS (POD-755) — cheapest first,
 * measured, so the third column always reads down the page as a ramp. Sorted by
 * token share it read 0.7x / 9.1x / 6.8x / 38x, and a column of multiples that
 * nearly ramps and then doesn't is the one thing on this surface a reader has to
 * stop and re-check. It is the measured ratio rather than `TOKEN_CLASSES`' own
 * list-price ramp because a provider that does not bill for cache writes at all
 * inverts a tier, and an order that is true of the price list but not of the
 * numbers beside it is no better than no order.
 */
export function UsageComposition({
  hint,
  summary,
  cold,
}: {
  hint: string
  summary: UsageBreakdown
  cold: boolean
}): JSX.Element {
  const totalTokens = summary.composition.reduce((n, c) => n + c.tokens, 0)
  const totalCost = summary.composition.reduce((n, c) => n + c.estCostUsd, 0)
  // A class with no tokens has no ratio, and no claim to a place on the ramp: it
  // sorts to the end rather than to the cheap end, where a `null` read as zero
  // would put it.
  const rows = [...summary.composition].sort(
    (a, b) => (a.costWeightRatio ?? Infinity) - (b.costWeightRatio ?? Infinity),
  )

  return (
    <section className="usage-section">
      <h3 className="usage-section-head">
        Composition
        <span className="usage-section-hint">{hint}</span>
      </h3>
      <div className="usage-comp">
        <div className="usage-comp-head" aria-hidden="true">
          <span />
          <span className="usage-comp-col">tokens</span>
          <span className="usage-comp-col">cost</span>
          <span className="usage-comp-col usage-comp-ratio-head">cost per token</span>
        </div>
        {rows.map((c) => (
          <div key={c.key} className="usage-comp-row">
            <span className="usage-comp-name">{c.label}</span>
            <CompCell part={c.tokens} whole={totalTokens} cold={cold} />
            <CompCell part={c.estCostUsd} whole={totalCost} cold={cold} />
            {/* "0.7x its weight" left the multiple without a referent under a
                heading that names a price — x what? The quotient is this class's
                per-token cost over the window's blended one, so the cell says
                so. Above average takes Strong ink and below it stays Muted: the
                deviation is the reading, and it is an ink step rather than the
                attention hue, which The Signal Rule reserves for what is asking
                something of the operator. Three of four rows lit gold made a
                token price look like a decision waiting on you. */}
            <span
              className="usage-comp-ratio"
              data-heavy={
                !cold && c.costWeightRatio !== null && c.costWeightRatio > 1 ? '' : undefined
              }
            >
              {cold ? (
                <Unfilled ch={10} />
              ) : c.costWeightRatio === null ? (
                '—'
              ) : (
                <>
                  {formatCostWeightRatio(c.costWeightRatio)} <span>average</span>
                </>
              )}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}

/** One share: a bar on a 0–100% scale and the number it draws. */
function CompCell({
  part,
  whole,
  cold,
}: {
  part: number
  whole: number
  cold: boolean
}): JSX.Element {
  const pct = whole > 0 ? (part / whole) * 100 : 0
  return (
    <span className="usage-comp-cell">
      <ShareTrack pct={pct} cold={cold} />
      <span className="usage-comp-pct">
        {cold ? <Unfilled ch={4} /> : formatShare(part, whole)}
      </span>
    </span>
  )
}

/**
 * One share on a 0–100% scale.
 *
 * NO PERCENTAGE FLOOR (POD-755). A `Math.max(0.6, pct)` minimum drew 0.3% and
 * 0.7% at exactly the same length — two different readings as one mark — and
 * 0.6% of a 570px track is 3.4px, which under the rail's own 2.5px radius is a
 * circle: the token column of a cache-heavy week came out as one long bar and
 * three specks of dirt. The floor is now 2px of CSS `min-width` on the fill, so a
 * sliver keeps its true length wherever it has one and the tiniest marks still
 * differ from each other. The fill's radius tightens with it — a mark this short
 * has to read as a tick, and a pill that narrow reads as a bead.
 */
function ShareTrack({ pct, cold }: { pct: number; cold: boolean }): JSX.Element {
  return (
    <span className="usage-comp-track">
      {!cold && pct > 0 && <span className="usage-comp-fill" style={{ width: `${pct}%` }} />}
    </span>
  )
}

/**
 * The model ranking, sorted by cost — the measure the sheet leads with. The
 * share rail is of COST for the same reason: a rail measuring one thing under a
 * column ordered by another is two answers to one question.
 */
export function UsageModels({
  hint,
  summary,
  cold,
}: {
  hint: string
  summary: UsageBreakdown
  cold: boolean
}): JSX.Element {
  const topCost = Math.max(0, ...summary.models.map((m) => m.estCostUsd))
  // Three rows: the table is the one region whose LENGTH is genuinely unknown
  // before the answer, and holding a plausible few keeps the sheet from growing
  // under the pointer.
  const placeholders = [0, 1, 2]

  return (
    <section className="usage-section">
      <h3 className="usage-section-head">
        By model
        <span className="usage-section-hint">{hint}</span>
      </h3>
      <div className="usage-table-scroll">
        <table className="usage-table">
          <thead>
            <tr>
              <th scope="col" className="usage-th-model">
                Model
              </th>
              <th scope="col" className="usage-th-provider">
                Provider
              </th>
              {/* The rail's header is blank on purpose: it is the same measure
                  as the API-equivalent column, drawn instead of written. */}
              <th scope="col" />
              <th scope="col" className="usage-th-num">
                Tokens
              </th>
              <th scope="col" className="usage-th-num">
                Replies
              </th>
              <th scope="col" className="usage-th-num">
                API-equivalent
              </th>
            </tr>
          </thead>
          <tbody>
            {cold
              ? placeholders.map((r) => (
                  <tr key={r}>
                    <td>
                      <Unfilled ch={14} />
                    </td>
                    <td className="usage-th-provider">
                      <Unfilled ch={7} />
                    </td>
                    <td className="usage-td-share">
                      <span className="usage-share-track" />
                    </td>
                    <td className="usage-th-num">
                      <Unfilled ch={5} />
                    </td>
                    <td className="usage-th-num">
                      <Unfilled ch={5} />
                    </td>
                    <td className="usage-th-num">
                      <Unfilled ch={6} />
                    </td>
                  </tr>
                ))
              : summary.models.map((m) => (
                  <tr key={m.model}>
                    <td className="usage-td-model">{m.model}</td>
                    <td className="usage-th-provider usage-td-provider">
                      {USAGE_PROVIDER_LABEL[m.provider]}
                    </td>
                    <td className="usage-td-share">
                      <span className="usage-share-track">
                        <span
                          className="usage-share-fill"
                          style={{
                            width: `${topCost > 0 ? (m.estCostUsd / topCost) * 100 : 0}%`,
                          }}
                        />
                      </span>
                    </td>
                    <td className="usage-th-num">{formatTokens(m.totalTokens)}</td>
                    <td className="usage-th-num">{formatCount(m.messages)}</td>
                    <td className="usage-th-num usage-td-cost">{formatUsd(m.estCostUsd)}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export interface ProvenanceFact {
  label: string
  /** Null until it is known. */
  value: string | null
  wide: boolean
  ch: number
}

/**
 * Where these numbers come from — the sheet's footer bar.
 *
 * It was a paragraph capped at a 72ch measure under a full-width rule, which
 * left the bottom third of the sheet as one block of text pushed against the
 * left edge and a hand's breadth of nothing beside it. A window does not end
 * that way: it CLOSES (DESIGN.md, The Status Strip). So the fine print became
 * the frame's bottom edge — full-bleed, `--bar` toned and hairline-topped, the
 * mirror of the sheet's own 36px header — carrying its facts as labelled cells
 * divided into a compact set of labelled readings.
 * The surface opens and closes on the same grammar.
 *
 * ATTRIBUTION IS A CELL HERE AND NOWHERE ELSE (POD-1861). Every by-task figure
 * on the sheet is short by whatever the harvest could not link to a task, and
 * that caveat belongs with the other three rather than repeated beside each
 * ranking — the same argument that put the list-price hedge in one place.
 *
 * Its type does NOT join the Reading Tier the sheet's content uses: chrome never
 * does (POD-407), and a frame whose text grew with its contents stops reading as
 * the frame.
 */
export function UsageProvenance({
  summary,
  cold,
  facts: extra,
}: {
  summary: UsageBreakdown
  cold: boolean
  /** What only this range can say about itself, after the source and the prices. */
  facts: readonly ProvenanceFact[]
}): JSX.Element {
  const pricing =
    summary.unpricedModels.length === 0
      ? 'Public per-model list price. Every model in this window matched a priced family.'
      : `Public per-model list price. ${formatCount(summary.unpricedModels.length)} ${summary.unpricedModels.length === 1 ? 'model used' : 'models used'} the fallback rate: ${summary.unpricedModels.join(', ')}.`
  // Each cell that is not knowable before its own read holds an unfilled slot,
  // so the bar is drawn at full height from the first frame and no cell appears
  // late. The two facts that are constants are simply true from the start.
  const facts: ProvenanceFact[] = [
    {
      label: 'Source',
      value: 'Claude Code, Codex, and Grok sessions on this machine',
      wide: false,
      ch: 30,
    },
    { label: 'Pricing', value: cold ? null : pricing, wide: true, ch: 48 },
    ...extra,
  ]
  return (
    <footer className="usage-provenance">
      {facts.map((f) => (
        <div key={f.label} className="usage-prov" data-wide={f.wide || undefined}>
          <span className="usage-prov-label">{f.label}</span>
          <span className="usage-prov-value">
            {f.value === null ? <Unfilled ch={f.ch} /> : f.value}
          </span>
        </div>
      ))}
    </footer>
  )
}
