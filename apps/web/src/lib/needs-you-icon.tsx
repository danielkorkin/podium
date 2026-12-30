import type { NeedsYouReason } from '@podium/model/browser'
import {
  Eye,
  type LucideIcon,
  MessageCircleQuestion,
  ShieldAlert,
  Split,
  TriangleAlert,
} from 'lucide-react'
import type { JSX } from 'react'
import { cn } from '@/lib/utils'

/** One picture per reason, the same on every screen that lists what needs you. */
export const NEEDS_YOU_ICON: Record<NeedsYouReason, LucideIcon> = {
  answer: MessageCircleQuestion,
  approve: ShieldAlert,
  decide: Split,
  review: Eye,
  failed: TriangleAlert,
}

/** Gold, because it waits on you; red only when the agent failed. */
export function needsYouInk(reason: NeedsYouReason | null | undefined): string {
  return reason === 'failed' ? 'text-destructive' : 'text-attention'
}

/** The dot beside the reason, in the same color. */
export function needsYouDot(reason: NeedsYouReason | null | undefined): string {
  return reason === 'failed' ? 'bg-destructive' : 'bg-attention'
}

/** Decorative: the words beside it say the reason. */
export function NeedsYouIcon({
  reason,
  size = 15,
  className,
}: {
  reason: NeedsYouReason
  size?: number
  className?: string
}): JSX.Element {
  const Icon = NEEDS_YOU_ICON[reason]
  return (
    <Icon
      size={size}
      aria-hidden="true"
      data-reason={reason}
      className={cn('flex-none', needsYouInk(reason), className)}
    />
  )
}
