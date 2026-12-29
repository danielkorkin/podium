import { AlertCircle } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { Spinner } from '@/components/ui/spinner'

export function SetupError({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 type-secondary text-foreground"
    >
      <AlertCircle className="mt-0.5 size-3.5 flex-none text-destructive" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

export function SetupBusyOverlay({
  title,
  detail,
}: {
  title: string
  detail: string
}): JSX.Element {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-background/70 p-6">
      <div
        role="status"
        aria-live="polite"
        className="flex w-full max-w-[456px] items-start gap-3 rounded-xl border border-border-strong bg-popover p-6 shadow-popover"
      >
        <Spinner size={16} className="mt-1 flex-none" />
        <div>
          <p className="type-reading font-semibold text-text-strong">{title}</p>
          <p className="mt-1 type-primary text-pretty text-muted-foreground">{detail}</p>
        </div>
      </div>
    </div>
  )
}
