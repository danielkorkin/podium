'use client'

import { Switch as SwitchPrimitive } from '@base-ui/react/switch'

import { cn } from '@/lib/utils'

function Switch({
  className,
  size = 'default',
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: 'sm' | 'default'
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-pressable
      data-size={size}
      className={cn(
        // Off is an outline with its knob at the start; on is filled ink with the knob
        // at the end. Shape and place carry it, so it never needs gold.
        'peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-text-faint after:absolute after:-inset-x-3 after:-inset-y-2 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-[18px] data-[size=default]:w-8 data-[size=sm]:h-3.5 data-[size=sm]:w-6 dark:aria-invalid:ring-destructive/40 data-checked:border-foreground data-checked:bg-foreground',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block translate-x-0.5 rounded-full bg-text-faint transition-[translate,background-color] duration-(--motion-state) ease-out group-data-[size=default]/switch:size-3 group-data-[size=sm]/switch:size-2 data-checked:bg-background group-data-[size=default]/switch:data-checked:translate-x-4 group-data-[size=sm]/switch:data-checked:translate-x-3"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
