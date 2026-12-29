import { type JSX, type ReactNode, useId } from 'react'
import { cn } from '@/lib/utils'
import { Spinner } from './spinner'

/**
 * A row in a list: a mark, a title, a quiet second line, and what sits at the
 * end. With `onClick` the whole row opens through one real button stretched
 * under the content, so the trailing actions stay separate controls and nothing
 * nests. Settings has its own taller version, `EntityRow`.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  actions,
  onClick,
  selected = false,
  disabled = false,
  pending = false,
  className,
}: {
  leading?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  /** Always visible: a time, a count, a state. */
  trailing?: ReactNode
  /** Controls that appear on hover and whenever the keyboard is in the row. */
  actions?: ReactNode
  onClick?: () => void
  selected?: boolean
  disabled?: boolean
  pending?: boolean
  className?: string
}): JSX.Element {
  const id = useId()
  return (
    <div
      data-slot="list-row"
      data-selected={selected || undefined}
      aria-busy={pending || undefined}
      className={cn(
        'group/list-row relative flex min-h-8 items-center gap-2 rounded-lg px-2 py-1.5',
        selected && 'bg-wash-strong',
        disabled && 'opacity-50',
        className,
      )}
    >
      {onClick && (
        <button
          type="button"
          data-pressable
          disabled={disabled || pending}
          aria-labelledby={`${id}-title`}
          aria-describedby={subtitle ? `${id}-subtitle` : undefined}
          aria-current={selected || undefined}
          onClick={onClick}
          className="absolute inset-0 rounded-[inherit] hover:bg-wash active:transform-none active:bg-wash-strong disabled:opacity-100 focus-visible:-outline-offset-2"
        />
      )}
      {(leading || pending) && (
        <span className="pointer-events-none relative flex w-4 flex-none items-center justify-center text-muted-foreground">
          {pending ? <Spinner /> : leading}
        </span>
      )}
      <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
        <span
          id={`${id}-title`}
          className={cn(
            'truncate type-primary text-foreground',
            selected && 'font-medium text-text-strong',
          )}
        >
          {title}
        </span>
        {subtitle && (
          <span id={`${id}-subtitle`} className="truncate type-secondary text-muted-foreground">
            {subtitle}
          </span>
        )}
      </span>
      {trailing && (
        <span className="pointer-events-none relative flex flex-none items-center gap-1.5 type-micro text-text-dim">
          {trailing}
        </span>
      )}
      {actions && (
        <span className="relative flex flex-none items-center gap-0.5 opacity-0 group-focus-within/list-row:opacity-100 group-hover/list-row:opacity-100 pointer-coarse:opacity-100">
          {actions}
        </span>
      )}
    </div>
  )
}
