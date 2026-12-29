import type { JSX } from 'react'
import { cn } from '@/lib/utils'

/**
 * Something is loading or being saved. The one spinner in the app; an agent at
 * work wears the WorkingMark instead (DESIGN.md §5). It takes the ink around it.
 * Under reduced motion it stands still, so put a word beside it: `LoadingState`
 * and a Button's `pendingLabel` already do.
 */
export function Spinner({
  size = 14,
  className,
}: {
  size?: 12 | 14 | 16 | 24
  className?: string
}): JSX.Element {
  return (
    <svg
      data-slot="spinner"
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={size === 24 ? 1.5 : 2}
      strokeLinecap="round"
      className={cn('shrink-0 animate-spin', className)}
    >
      <circle cx="8" cy="8" r="6" opacity="0.25" />
      <path d="M8 2a6 6 0 0 1 6 6" />
    </svg>
  )
}
