import type { ComponentProps, JSX, ReactElement, ReactNode } from 'react'
import { Shortcut } from './kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

/** Long enough that crossing a toolbar shows nothing, short enough to feel asked for. */
const HINT_DELAY_MS = 400

/**
 * A control's name or explanation on hover and keyboard focus, with its shortcut.
 * Use it in place of `title`, which never appears for a keyboard and cannot show
 * a keycap. It is visual only: the control still needs its own accessible name.
 *
 * Pass `disabled` when the control is disabled. A disabled button gets no pointer
 * events, so the hint then listens on a wrapper and can say why.
 */
export function Hint({
  label,
  shortcut,
  disabled = false,
  side,
  align,
  children,
}: {
  label: ReactNode
  /** `mod+k`, `esc`, `shift+enter`. */
  shortcut?: string
  disabled?: boolean
  side?: ComponentProps<typeof TooltipContent>['side']
  align?: ComponentProps<typeof TooltipContent>['align']
  children: ReactElement
}): JSX.Element {
  return (
    <Tooltip>
      {disabled ? (
        <TooltipTrigger delay={HINT_DELAY_MS} render={<span className="inline-flex min-w-0" />}>
          {children}
        </TooltipTrigger>
      ) : (
        <TooltipTrigger delay={HINT_DELAY_MS} render={children} />
      )}
      <TooltipContent side={side} align={align}>
        {label}
        {shortcut && <Shortcut keys={shortcut} />}
      </TooltipContent>
    </Tooltip>
  )
}
