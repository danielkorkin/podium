import type { ComponentProps, JSX } from 'react'
import { ariaShortcut } from '@/lib/mod-chord'
import { Button } from './button'
import { Hint } from './hint'

const SIZE = { xs: 'icon-xs', sm: 'icon-sm', default: 'icon' } as const

/**
 * A button that is only an icon. `label` is required: it is the accessible name
 * and the hint. Give the icon no name of its own.
 */
export function IconButton({
  label,
  shortcut,
  hint = label,
  hintSide,
  size = 'sm',
  variant = 'ghost',
  disabled,
  ...props
}: Omit<ComponentProps<typeof Button>, 'size' | 'aria-label' | 'title' | 'pendingLabel'> & {
  label: string
  /** `mod+k`; shown in the hint and announced. */
  shortcut?: string
  /** What the hint says when it should say more than the name. `false` for none. */
  hint?: string | false
  hintSide?: ComponentProps<typeof Hint>['side']
  /** 24, 28 or 32px. */
  size?: keyof typeof SIZE
}): JSX.Element {
  const button = (
    <Button
      type="button"
      {...props}
      variant={variant}
      size={SIZE[size]}
      disabled={disabled}
      aria-label={label}
      aria-keyshortcuts={shortcut ? ariaShortcut(shortcut) : undefined}
    />
  )
  if (hint === false) return button
  return (
    <Hint label={hint} shortcut={shortcut} side={hintSide} disabled={disabled}>
      {button}
    </Hint>
  )
}
