import { Radio as RadioPrimitive } from '@base-ui/react/radio'
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group'
import type { JSX } from 'react'
import { cn } from '@/lib/utils'

export function RadioGroup<T>({ className, ...props }: RadioGroupPrimitive.Props<T>): JSX.Element {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn('flex flex-col gap-2', className)}
      {...props}
    />
  )
}

/** Wrap it in a `<label>` with its text, so the words are part of the target. */
export function Radio<T>({ className, ...props }: RadioPrimitive.Root.Props<T>): JSX.Element {
  return (
    <RadioPrimitive.Root
      data-slot="radio"
      data-pressable
      className={cn(
        'relative flex size-4 shrink-0 items-center justify-center rounded-full border border-text-faint after:absolute after:-inset-1 data-checked:border-foreground data-checked:bg-foreground',
        className,
      )}
      {...props}
    >
      <RadioPrimitive.Indicator className="size-1.5 rounded-full bg-background" />
    </RadioPrimitive.Root>
  )
}
