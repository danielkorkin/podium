import type { JSX, ReactNode } from 'react'
import { Radio } from '@/components/ui/radio-group'
import { cn } from '@/lib/utils'
import { AsciiWordmark } from './podium-wordmark'

/**
 * The full-window frame for every screen shown before there is a workspace:
 * sign-in, the first install question, network setup, an invite, a refused
 * workspace. One card on the app's own ground, in the app's own theme, so the
 * step after it looks like the same product. The page scrolls; nothing in it is
 * ever cut off by a short window.
 */
export function SetupPage({
  wordmark = false,
  title,
  description,
  size = 'sm',
  tone,
  className,
  children,
}: {
  /** The Podium wordmark above the card. Leave it off where the card needs the height. */
  wordmark?: boolean
  title: ReactNode
  description?: ReactNode
  /** `sm` holds one short form, `md` a list of choices, `lg` two columns. */
  size?: 'sm' | 'md' | 'lg'
  tone?: 'success'
  className?: string
  children?: ReactNode
}): JSX.Element {
  return (
    <div
      className={cn(
        'flex h-full min-h-0 flex-col overflow-x-hidden overflow-y-auto bg-background px-4 py-4 font-sans text-foreground',
        className,
      )}
    >
      <div
        className={cn(
          'm-auto flex w-full flex-col items-center gap-6',
          size === 'sm' ? 'max-w-[400px]' : size === 'md' ? 'max-w-[560px]' : 'max-w-[760px]',
        )}
      >
        {wordmark && (
          <AsciiWordmark color={tone === 'success' ? 'var(--success)' : 'var(--text-strong)'} />
        )}
        <main className="flex w-full min-w-0 flex-col gap-4 rounded-xl border border-border-strong bg-card px-6 py-5">
          <header>
            <h1 className="type-title font-semibold text-balance text-text-strong">{title}</h1>
            {description && (
              <p className="mt-1 type-primary text-pretty text-muted-foreground">{description}</p>
            )}
          </header>
          {children}
        </main>
      </div>
    </div>
  )
}

/** A label over its field, with an optional line of help under it. */
export function SetupField({
  label,
  htmlFor,
  help,
  helpId,
  children,
}: {
  label: ReactNode
  htmlFor: string
  help?: ReactNode
  helpId?: string
  children: ReactNode
}): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={htmlFor} className="type-secondary font-medium text-foreground">
        {label}
      </label>
      {children}
      {help && (
        <p id={helpId} className="type-secondary text-pretty text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  )
}

/** One answer in a `RadioGroup`: the whole row is the target. */
export function SetupOption({
  id,
  value,
  title,
  children,
}: {
  id?: string
  value: string
  title: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Radio renders the control this label wraps
    <label
      id={id}
      className="flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-border-strong px-3 py-2 transition-colors duration-(--motion-state) hover:bg-wash has-data-checked:border-text-dim has-data-checked:bg-wash has-data-disabled:cursor-default has-data-disabled:opacity-60"
    >
      <Radio value={value} className="mt-0.5" />
      <SetupOptionText title={title}>{children}</SetupOptionText>
    </label>
  )
}

export function SetupOptionText({
  title,
  children,
}: {
  title: ReactNode
  children: ReactNode
}): JSX.Element {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="type-primary font-medium text-text-strong">{title}</span>
      <span className="type-secondary text-pretty text-muted-foreground">{children}</span>
    </span>
  )
}
