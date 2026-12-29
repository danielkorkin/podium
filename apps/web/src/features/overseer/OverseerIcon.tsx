import type { JSX } from 'react'

/** The Overseer's mark: a night lamp, left on while the person is away. */
export function OverseerIcon({
  size = 16,
  className,
}: {
  size?: number
  className?: string
}): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M9 5.6V5a3 3 0 0 1 6 0v.6" />
      <path d="M5.6 7.8h12.8" />
      <path d="M7.4 7.8 5.8 18.6h12.4L16.6 7.8" />
      <path d="M4.6 21.2h14.8" />
      <circle cx="12" cy="13.4" r="2.7" />
    </svg>
  )
}
