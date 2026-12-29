import { type ComponentProps, forwardRef, type ReactElement } from 'react'
import { Hint } from '@/components/ui/hint'

/** Disabled controls still explain their value and how to make a choice. */
export function ControlHelp({
  help,
  disabled = false,
  children,
}: {
  help: string
  disabled?: boolean
  children: ReactElement
}) {
  return (
    <Hint label={help} disabled={disabled}>
      {children}
    </Hint>
  )
}

/** For menus that merge their events and ref into a custom trigger. */
export const HelpButton = forwardRef<
  HTMLButtonElement,
  ComponentProps<'button'> & { help: string }
>(function HelpButton({ help, ...props }, ref) {
  return (
    <ControlHelp help={help} disabled={props.disabled}>
      <button {...props} ref={ref} aria-description={help} />
    </ControlHelp>
  )
})
