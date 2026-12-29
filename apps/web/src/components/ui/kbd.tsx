import type { ComponentProps, JSX } from 'react'
import { shortcutKeys } from '@/lib/mod-chord'
import { cn } from '@/lib/utils'

/** One keycap. Inside a tooltip it takes the tooltip's own ink. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>): JSX.Element {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'inline-flex h-4 min-w-4 items-center justify-center rounded-sm border border-border-strong px-1 font-mono type-micro leading-none text-muted-foreground in-data-[slot=tooltip-content]:border-background/35 in-data-[slot=tooltip-content]:text-background',
        className,
      )}
      {...props}
    />
  )
}

/**
 * A shortcut as keycaps, spelled the way the person in front of it presses it:
 * `mod+k` is ⌘ K on Apple hardware and Ctrl K elsewhere.
 */
export function Shortcut({ keys, className }: { keys: string; className?: string }): JSX.Element {
  return (
    <span data-slot="shortcut" className={cn('inline-flex items-center gap-0.5', className)}>
      {shortcutKeys(keys).map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </span>
  )
}
