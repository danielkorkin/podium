import { mergeProps } from '@base-ui/react/merge-props'
import { useRender } from '@base-ui/react/use-render'
import { cva, type VariantProps } from 'class-variance-authority'
import type { JSX, ReactNode } from 'react'
import { WorkingMark } from '@/lib/motion/WorkingMark'
import { cn } from '@/lib/utils'

/**
 * A short label on something else. Tones say what the label means, never what
 * looks nice: gold is only for "needs you", red for failed, yellow for a caution.
 */
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center overflow-hidden rounded-full border border-transparent font-medium whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:shrink-0',
  {
    variants: {
      variant: {
        secondary: 'bg-secondary text-secondary-foreground',
        outline: 'border-border-strong text-muted-foreground',
        /** Solid gold: how many things need you. One per region. */
        'needs-you': 'btn-primary-rim bg-primary text-primary-foreground',
        attention: 'bg-primary/15 text-attention',
        live: 'bg-live/12 text-info',
        success: 'bg-success/12 text-success',
        warning: 'bg-warning/12 text-warning',
        destructive: 'bg-destructive/10 text-destructive dark:bg-destructive/15',
        proposal: 'bg-proposal/12 text-proposal',
      },
      size: {
        default: 'h-5 gap-1 px-2 type-secondary [&>svg]:size-3',
        sm: 'h-4 gap-1 px-1.5 type-micro [&>svg]:size-2.5',
        /** A number and nothing else. */
        count: 'h-4 min-w-4 px-1 font-mono type-badge tabular-nums',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'default' },
  },
)

function Badge({
  className,
  variant,
  size,
  render,
  ...props
}: useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      { className: cn(badgeVariants({ variant, size }), className) },
      props,
    ),
    render,
    state: { slot: 'badge', variant: variant ?? 'secondary' },
  })
}

export type StatusTone =
  | 'needs-you'
  | 'working'
  | 'waiting'
  | 'idle'
  | 'done'
  | 'error'
  | 'warning'
  | 'proposal'

const STATUS: Record<StatusTone, { word: string; dot: string }> = {
  'needs-you': { word: 'text-attention', dot: 'border border-(--primary-rim) bg-primary' },
  working: { word: 'text-info', dot: '' },
  waiting: { word: 'text-muted-foreground', dot: 'border-[1.5px] border-text-faint' },
  idle: { word: 'text-text-dim', dot: 'border-[1.5px] border-text-faint' },
  done: { word: 'text-muted-foreground', dot: 'bg-success' },
  error: { word: 'text-destructive', dot: 'bg-destructive' },
  warning: { word: 'text-warning', dot: 'bg-warning' },
  proposal: { word: 'text-proposal', dot: 'border-[1.5px] border-proposal' },
}

/**
 * A state as a mark and a word: "● Needs you · answer". The mark differs in
 * shape as well as color, and the word is always there. Only `working` moves,
 * and only while an agent is computing.
 */
function StatusWord({
  tone,
  children,
  className,
}: {
  tone: StatusTone
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <span
      data-slot="status-word"
      data-tone={tone}
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 type-secondary',
        STATUS[tone].word,
        className,
      )}
    >
      {tone === 'working' ? (
        <WorkingMark size={12} />
      ) : (
        <span
          aria-hidden="true"
          className={cn('size-[7px] flex-none rounded-full', STATUS[tone].dot)}
        />
      )}
      <span className="truncate">{children}</span>
    </span>
  )
}

export { Badge, badgeVariants, StatusWord }
