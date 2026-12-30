import { useUi } from '@podium/client-core/react'
import { observer } from '@podium/client-graph/react'
import { needsYou } from '@podium/client-graph/worklist/needs-you'
import { needsYouQuestion, needsYouTitle } from '@podium/client-graph/worklist/needs-you-question'
import { needsYouCountLabel } from '@podium/model/browser'
import type { JSX } from 'react'
import { openNeed } from '@/app/open-need'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { CardAge } from '@/features/issues/CardAge'
import { NeedsYouIcon } from '@/lib/needs-you-icon'
import { NeedWords } from './NeedWords'

/**
 * WHAT WORK OPENS ON WHEN SOMEONE WAITS: how many, the one who has waited
 * longest, and the way there, above the new-task box. Nothing when nobody does.
 */
export const NeedsYouHome = observer(function NeedsYouHome(): JSX.Element | null {
  const pool = useWorklistPool()
  const ui = useUi()
  const needs = pool ? needsYou(pool).entries : []
  const need = needs[0]
  if (!pool || !need) return null
  return (
    <section
      data-testid="needs-home"
      aria-labelledby="needs-home-title"
      className="mx-auto w-full max-w-[796px] flex-none px-12 pt-12 max-md:px-4 max-md:pt-4"
    >
      <h2 id="needs-home-title" className="type-title font-semibold text-text-strong">
        {needsYouCountLabel(needs.length)}
      </h2>
      <div className="mt-3 flex items-center gap-3 rounded-lg border border-border-strong px-4 py-3">
        <NeedsYouIcon reason={need.reason} size={16} />
        <div className="min-w-0 flex-1">
          <p className="truncate type-primary font-medium text-foreground">
            {needsYouTitle(pool, need)}
          </p>
          <p className="line-clamp-2 type-secondary text-muted-foreground">
            <NeedWords reason={need.reason} question={needsYouQuestion(pool, need)} />
          </p>
        </div>
        {need.sinceMs > 0 && (
          <span className="flex-none type-micro text-text-dim tabular-nums">
            <CardAge stamp={new Date(need.sinceMs).toISOString()} />
          </span>
        )}
        <Button type="button" onClick={() => openNeed(need, ui)}>
          Go to it
        </Button>
      </div>
    </section>
  )
})
