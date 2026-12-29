import { ArrowLeft, ArrowRight } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * The frame every setup step is drawn in. Until setup finishes it is the ONLY
 * thing on screen (POD-1174): AppShell renders no sidebars, no dock, no rail and
 * no status strip, and the window bar keeps nothing but its drag region and the
 * platform window buttons. There is deliberately no way out of here — an empty
 * Podium is not a product tour, and "Explore Podium" used to drop people into
 * one and let them conclude it was broken.
 */
export function ActivationShell({
  eyebrow,
  title,
  description,
  icon,
  contentClassName,
  frameClassName,
  descriptionClassName,
  children,
}: {
  eyebrow: string
  title: string
  description: ReactNode
  icon?: ReactNode
  contentClassName?: string
  frameClassName?: string
  descriptionClassName?: string
  children: ReactNode
}): JSX.Element {
  return (
    <main
      className="native-agents-pane relative min-h-0 min-w-0 overflow-hidden"
      aria-labelledby="activation-title"
    >
      <div
        data-activation-scroll
        className="workspace-sheet min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
      >
        {/* shrink-0 is load-bearing (POD-1200). The sheet above is a column flex
            container, so this frame is a flex ITEM: with the default shrink it is
            squashed to the sheet's height the moment a step is taller than the
            window, its children spill past its padding box, and the last control
            on the step ends up flush against the bottom of the window with the
            step's whole `pb-*` above it, out of the flow. Refusing to shrink
            makes the frame as tall as its content again, which is what puts the
            bottom padding back UNDER the last row where it was written to be. */}
        <div
          className={cn(
            'mx-auto flex min-h-full w-full max-w-[928px] shrink-0 flex-col px-6 py-8 font-sans',
            frameClassName,
          )}
        >
          <p className="flex items-center gap-2 type-secondary font-medium text-muted-foreground [&_svg]:size-4 [&_svg]:text-text-faint">
            {icon}
            {eyebrow}
          </p>
          <h1
            id="activation-title"
            className="mt-3 type-subject font-semibold text-balance text-text-strong"
          >
            {title}
          </h1>
          <p
            className={cn(
              'mt-2 max-w-[68ch] type-reading text-pretty text-muted-foreground',
              descriptionClassName,
            )}
          >
            {description}
          </p>
          <div className={cn('mt-8', contentClassName)}>{children}</div>
        </div>
      </div>
    </main>
  )
}

/** A panel inside a setup step. Every step's content sits in these. */
export function ActivationCard({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}): JSX.Element {
  return (
    <section className={cn('rounded-xl border border-border-strong bg-engraved p-6', className)}>
      {children}
    </section>
  )
}

/** The heading and one explanation at the top of a card, after an optional mark. */
export function ActivationCardHeading({
  mark,
  title,
  htmlFor,
  children,
}: {
  mark?: ReactNode
  title: ReactNode
  /** Makes the heading the label of the card's one field. */
  htmlFor?: string
  children?: ReactNode
}): JSX.Element {
  return (
    <div className="flex items-start gap-3">
      {mark}
      <div className="min-w-0">
        <h2 className="type-reading font-semibold text-text-strong">
          {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : title}
        </h2>
        {children && (
          <p className="mt-1 max-w-[72ch] type-primary text-pretty text-muted-foreground">
            {children}
          </p>
        )}
      </div>
    </div>
  )
}

/** The step's place in a real sequence. */
export function ActivationStepNumber({ children }: { children: number }): JSX.Element {
  return (
    <span className="mt-px flex size-5 flex-none items-center justify-center rounded-full border border-border-strong font-mono type-micro text-muted-foreground">
      {children}
    </span>
  )
}

/**
 * One answer to the question the step asks. The whole card is the target — the
 * button's `::after` covers it — so the action label never has to repeat the
 * heading, and the heading stays a real heading instead of illegal flow content
 * inside a `<button>`.
 */
export function ActivationChoice({
  icon,
  title,
  badge,
  description,
  action,
  primary = false,
  onSelect,
}: {
  icon: ReactNode
  title: string
  badge?: string
  description: ReactNode
  action: string
  primary?: boolean
  onSelect: () => void
}): JSX.Element {
  return (
    <article className="group relative flex flex-col rounded-xl border border-border-strong bg-engraved p-6 transition-colors duration-(--motion-state) hover:border-text-faint">
      <span className="flex-none text-text-dim [&_svg]:size-5" aria-hidden="true">
        {icon}
      </span>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <h2 className="type-reading font-semibold text-text-strong">{title}</h2>
        {badge && <Badge variant="outline">{badge}</Badge>}
      </div>
      <p className="mt-1 mb-6 type-primary text-pretty text-muted-foreground">{description}</p>
      <Button
        type="button"
        variant={primary ? 'default' : 'outline'}
        onClick={onSelect}
        // Without the pressed transform: it would shrink `::after` to the button
        // mid-press and lose a click made elsewhere on the card.
        className="mt-auto self-start after:absolute after:inset-0 after:rounded-xl after:content-[''] active:transform-none"
      >
        {action}
        <ArrowRight aria-hidden="true" />
      </Button>
    </article>
  )
}

/** Back goes exactly one step up, on every screen that has one above it. */
export function ActivationBack({
  label = 'Back',
  disabled = false,
  onBack,
}: {
  label?: string
  disabled?: boolean
  onBack: () => void
}): JSX.Element {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onBack}
      disabled={disabled}
      className="-ml-2.5 text-muted-foreground"
    >
      <ArrowLeft aria-hidden="true" />
      {label}
    </Button>
  )
}
