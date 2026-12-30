import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { MENU_PANEL } from '@/lib/menu-surface'
import { cn } from '@/lib/utils'
import { InlineError, LoadingState } from './states'

/** A name, and quieter beside it what tells two of the same name apart. */
export function ComboboxOption({
  children,
  detail,
}: {
  children: ReactNode
  detail?: ReactNode
}): JSX.Element {
  return (
    <>
      {/* One line in the button; in the list a long name may take two. */}
      <span className="min-w-0 flex-1 truncate in-data-[slot=combobox-item]:line-clamp-2 in-data-[slot=combobox-item]:whitespace-normal in-data-[slot=combobox-item]:break-words">
        {children}
      </span>
      {detail && (
        <span className="max-w-1/2 flex-none truncate type-micro text-text-dim">{detail}</span>
      )}
    </>
  )
}

/**
 * Choose one of many by typing part of its name. For a short fixed list use
 * `Select`. The caller filters: `items` are the ids that match `query`, best
 * first, and `renderItem` draws one, both in the list and as the chosen value.
 *
 * Down or Enter opens it and typing searches; arrows move, Enter picks, Escape
 * closes and gives focus back to the button.
 */
export function Combobox({
  id,
  label,
  searchLabel,
  items,
  value,
  onValueChange,
  renderItem,
  query,
  onQueryChange,
  open,
  onOpenChange,
  pending = false,
  error,
  onRetry,
  heading,
  empty,
  noMatch,
  disabled = false,
  className,
}: {
  /** Given by the field, so its label names this control. */
  id?: string
  /** "Choose a task": what the button says while nothing is chosen. */
  label: string
  /** "Search tasks" */
  searchLabel: string
  items: readonly string[]
  /** The chosen id, or empty. */
  value: string
  onValueChange: (value: string) => void
  renderItem: (id: string) => ReactNode
  query: string
  onQueryChange: (query: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Still reading: matches found so far stay on screen. */
  pending?: boolean
  /** What went wrong, and what is shown instead. Matches found so far stay. */
  error?: ReactNode
  onRetry?: () => void
  /** What the list holds, when that is less than everything: "Running sessions". */
  heading?: ReactNode
  /** Nothing to choose from: "No tasks yet." */
  empty: ReactNode
  /** Nothing matches what was typed. */
  noMatch: (query: string) => ReactNode
  disabled?: boolean
  className?: string
}): JSX.Element {
  const typed = query.trim()
  return (
    <ComboboxPrimitive.Root
      items={items}
      filter={null}
      value={value || null}
      onValueChange={(next) => onValueChange(next ?? '')}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) onQueryChange('')
      }}
      inputValue={query}
      onInputValueChange={onQueryChange}
      autoHighlight
      disabled={disabled}
    >
      <ComboboxPrimitive.Trigger
        id={id}
        // Without a field label it says what it chooses, also once something is chosen.
        aria-label={id ? undefined : label}
        data-slot="select-trigger"
        data-pressable
        className={cn(
          'flex h-8 w-full min-w-0 items-center gap-1.5 rounded-md border border-border-strong bg-transparent pr-2 pl-2.5 text-left type-primary select-none hover:border-text-faint hover:bg-wash active:bg-wash-strong disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/60',
          className,
        )}
      >
        {value ? (
          renderItem(value)
        ) : (
          <span className="min-w-0 flex-1 truncate text-text-dim">{label}</span>
        )}
        <ChevronDownIcon aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
      </ComboboxPrimitive.Trigger>
      <ComboboxPrimitive.Portal>
        <ComboboxPrimitive.Positioner
          sideOffset={4}
          align="start"
          className="isolate z-(--layer-menu)"
        >
          <ComboboxPrimitive.Popup
            data-slot="combobox-content"
            aria-label={label}
            className={cn(
              'popup-motion',
              MENU_PANEL,
              'flex max-h-[min(20rem,var(--available-height))] w-(--anchor-width) min-w-[min(24rem,var(--available-width))] flex-col',
            )}
          >
            <ComboboxPrimitive.Input
              placeholder={`${searchLabel}…`}
              aria-label={searchLabel}
              className="input mb-1.5 flex-none py-1.5"
            />
            {error && (
              <InlineError onRetry={onRetry} className="flex-none px-1.5 pb-1.5">
                {error}
              </InlineError>
            )}
            {pending && items.length === 0 && (
              <LoadingState inline label="Searching…" className="px-1.5 py-2" />
            )}
            <ComboboxPrimitive.Empty className="px-1.5 type-secondary text-muted-foreground not-empty:py-2">
              {pending || error ? null : typed ? noMatch(typed) : empty}
            </ComboboxPrimitive.Empty>
            {heading && items.length > 0 && (
              <p className="flex-none px-1.5 pb-1 type-micro text-text-dim">{heading}</p>
            )}
            <ComboboxPrimitive.List className="min-h-0 overflow-y-auto">
              {(item: string) => (
                <ComboboxPrimitive.Item
                  key={item}
                  value={item}
                  data-slot="combobox-item"
                  data-pressable
                  className="flex min-h-7 items-center gap-2 rounded-md px-1.5 py-1 type-primary outline-none select-none data-highlighted:bg-wash data-highlighted:text-text-strong"
                >
                  {renderItem(item)}
                  <span className="flex size-4 flex-none items-center justify-center">
                    <ComboboxPrimitive.ItemIndicator>
                      <CheckIcon aria-hidden="true" className="size-4" />
                    </ComboboxPrimitive.ItemIndicator>
                  </span>
                </ComboboxPrimitive.Item>
              )}
            </ComboboxPrimitive.List>
          </ComboboxPrimitive.Popup>
        </ComboboxPrimitive.Positioner>
      </ComboboxPrimitive.Portal>
    </ComboboxPrimitive.Root>
  )
}
