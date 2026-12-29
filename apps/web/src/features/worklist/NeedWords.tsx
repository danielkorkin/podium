import type { NeedsYouReason } from '@podium/model/browser'
import type { JSX } from 'react'
import { needsYouInk } from '@/lib/needs-you-icon'
import { cn } from '@/lib/utils'

/** "Answer Keep the old key?": the shared reason word, then what is asked. */
export function NeedWords({
  reason,
  question,
}: {
  reason: NeedsYouReason
  question: string | null
}): JSX.Element {
  return (
    <>
      <span className={cn('inline-block font-medium first-letter:uppercase', needsYouInk(reason))}>
        {reason}
      </span>
      {question && ` ${question}`}
    </>
  )
}
