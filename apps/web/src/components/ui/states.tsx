import { CircleAlert, CloudOff, Info, TriangleAlert, X } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './button'
import { IconButton } from './icon-button'
import { Spinner } from './spinner'

function Block({
  slot,
  role,
  size = 'default',
  className,
  children,
}: {
  slot: string
  role?: 'status' | 'alert'
  size?: 'default' | 'sm'
  className?: string
  children: ReactNode
}): JSX.Element {
  return (
    <div
      data-slot={slot}
      role={role}
      className={cn(
        'flex flex-col items-center justify-center text-center',
        size === 'sm' ? 'gap-1 px-4 py-4' : 'gap-1.5 px-6 py-10',
        className,
      )}
    >
      {children}
    </div>
  )
}

/**
 * Nothing here, and that is fine. Say what will appear, then offer the one action
 * that fills it. Never use it while loading or after an error.
 */
export function EmptyState({
  icon,
  title,
  children,
  action,
  size,
  className,
}: {
  icon?: ReactNode
  title: ReactNode
  /** One sentence. */
  children?: ReactNode
  action?: ReactNode
  size?: 'default' | 'sm'
  className?: string
}): JSX.Element {
  return (
    <Block slot="empty-state" size={size} className={className}>
      {icon && (
        <span aria-hidden="true" className="mb-1 text-text-faint [&_svg]:size-5">
          {icon}
        </span>
      )}
      <p className="type-primary font-medium text-foreground">{title}</p>
      {children && (
        <p className="max-w-[46ch] type-secondary text-pretty text-muted-foreground">{children}</p>
      )}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </Block>
  )
}

/** Waiting for content. It fades in after a moment, so a fast answer never flashes it. */
export function LoadingState({
  label = 'Loading…',
  size,
  inline = false,
  className,
}: {
  label?: string
  size?: 'default' | 'sm'
  /** A line in a list or panel instead of a centered block. */
  inline?: boolean
  className?: string
}): JSX.Element {
  const fade = 'animate-in fade-in-0 fill-mode-both delay-300 type-secondary text-muted-foreground'
  const content = (
    <span className="inline-flex items-center gap-2">
      <Spinner />
      {label}
    </span>
  )
  return inline ? (
    <span
      data-slot="loading-state"
      role="status"
      className={cn('inline-flex items-center', fade, className)}
    >
      {content}
    </span>
  ) : (
    <Block slot="loading-state" role="status" size={size} className={cn(fade, className)}>
      {content}
    </Block>
  )
}

/** A line of error beside the thing that failed, with the way forward. */
export function InlineError({
  children,
  onRetry,
  retrying = false,
  retryLabel = 'Try again',
  action,
  className,
}: {
  /** What happened, then what to do: "Couldn't load usage." */
  children: ReactNode
  onRetry?: () => void
  retrying?: boolean
  retryLabel?: string
  action?: ReactNode
  className?: string
}): JSX.Element {
  return (
    <div
      data-slot="inline-error"
      role="alert"
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 type-secondary text-destructive',
        className,
      )}
    >
      <CircleAlert size={14} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 flex-1 basis-40 text-pretty [overflow-wrap:anywhere]">
        {children}
      </span>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          pending={retrying}
          pendingLabel="Trying…"
          onClick={onRetry}
        >
          {retryLabel}
        </Button>
      )}
      {action}
    </div>
  )
}

/** The whole panel or page failed to load. */
export function ErrorState({
  title,
  children,
  onRetry,
  retrying = false,
  retryLabel = 'Try again',
  action,
  size,
  className,
}: {
  title: ReactNode
  children?: ReactNode
  onRetry?: () => void
  retrying?: boolean
  retryLabel?: string
  action?: ReactNode
  size?: 'default' | 'sm'
  className?: string
}): JSX.Element {
  return (
    <Block slot="error-state" role="alert" size={size} className={className}>
      <CircleAlert size={20} aria-hidden="true" className="mb-1 text-destructive" />
      <p className="type-primary font-medium text-foreground">{title}</p>
      {children && (
        <p className="max-w-[46ch] type-secondary text-pretty text-muted-foreground [overflow-wrap:anywhere]">
          {children}
        </p>
      )}
      {(onRetry || action) && (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              pending={retrying}
              pendingLabel="Trying…"
              onClick={onRetry}
            >
              {retryLabel}
            </Button>
          )}
          {action}
        </div>
      )}
    </Block>
  )
}

const NOTICE = {
  info: { icon: Info, box: 'border-border-strong bg-wash', ink: 'text-muted-foreground' },
  offline: { icon: CloudOff, box: 'border-border-strong bg-wash', ink: 'text-muted-foreground' },
  warning: {
    icon: TriangleAlert,
    box: 'border-warning/30 bg-warning/8',
    ink: 'text-warning',
  },
  error: {
    icon: CircleAlert,
    box: 'border-destructive/30 bg-destructive/8',
    ink: 'text-destructive',
  },
} as const

/**
 * A message that stays while it is true: offline, a caution, a failed step. The
 * page under it keeps working, so say what still works. For "saved" and other
 * passing news use a toast.
 */
export function Notice({
  tone = 'info',
  title,
  children,
  action,
  onDismiss,
  className,
}: {
  tone?: keyof typeof NOTICE
  title: ReactNode
  children?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  className?: string
}): JSX.Element {
  const { icon: Icon, box, ink } = NOTICE[tone]
  return (
    <div
      data-slot="notice"
      data-tone={tone}
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2', box, className)}
    >
      <Icon size={14} aria-hidden="true" className={cn('mt-0.5 shrink-0', ink)} />
      <div className="min-w-0 flex-1">
        <p className="type-primary font-medium text-text-strong">{title}</p>
        {children && (
          <div className="mt-0.5 type-secondary text-pretty text-muted-foreground">{children}</div>
        )}
      </div>
      {action && <div className="flex shrink-0 items-center gap-1.5">{action}</div>}
      {onDismiss && (
        <IconButton label="Dismiss" size="xs" onClick={onDismiss} className="-my-0.5 -mr-1">
          <X aria-hidden="true" />
        </IconButton>
      )}
    </div>
  )
}
