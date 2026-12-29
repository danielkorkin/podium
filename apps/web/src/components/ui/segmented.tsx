import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import type { JSX, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface Segment<T extends string> {
  value: T
  label: string
  icon?: ReactNode
  disabled?: boolean
  /** What it does, or why it is unavailable; the label when absent. */
  hint?: string
}

/**
 * Pick one of a few, all visible at once. Arrow keys move between segments and
 * Enter or Space picks. For switching between panels use `Tabs`; past about five
 * choices use `Select`.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  onValueChange,
  options,
  size = 'default',
  iconOnly = false,
  disabled = false,
  className,
}: {
  /** What is being chosen; the group's accessible name. */
  label: string
  value: T
  onValueChange: (value: T) => void
  options: readonly Segment<T>[]
  size?: 'sm' | 'default'
  /** Draw only the icons; each label stays the segment's name and hint. */
  iconOnly?: boolean
  disabled?: boolean
  className?: string
}): JSX.Element {
  return (
    <ToggleGroup
      data-slot="segmented"
      aria-label={label}
      disabled={disabled}
      value={[value]}
      onValueChange={(next) => {
        // Pressing the live segment again would clear it; one is always chosen.
        const picked = next[0]
        if (picked !== undefined && picked !== value) onValueChange(picked as T)
      }}
      className={cn(
        'inline-flex max-w-full min-w-0 flex-wrap gap-0.5 rounded-lg bg-(--well-floor) p-0.5 inset-shadow-[0_1px_1px_var(--well-lip)] inset-ring inset-ring-(--well-rim)',
        className,
      )}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          data-slot="segment"
          data-pressable
          aria-label={iconOnly ? option.label : undefined}
          title={option.hint ?? (iconOnly ? option.label : undefined)}
          className={cn(
            'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent whitespace-nowrap text-muted-foreground select-none hover:text-foreground data-pressed:border-border-strong data-pressed:bg-(--well-cell) data-pressed:font-medium data-pressed:text-text-strong [&_svg]:shrink-0',
            size === 'sm' ? 'h-6 px-2 type-secondary' : 'h-7 px-2.5 type-primary',
            iconOnly && (size === 'sm' ? 'w-6 px-0' : 'w-7 px-0'),
          )}
        >
          {option.icon}
          {!iconOnly && option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}
