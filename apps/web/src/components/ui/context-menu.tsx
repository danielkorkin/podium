import {
  type ComponentProps,
  type JSX,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import { MENU_HEADER, MENU_HEADER_REF } from '@/lib/menu-surface'
import { cn } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu'

export interface ContextMenuAnchor {
  x: number
  y: number
}

/**
 * Where a context menu opens. A pointer gives its own position. The keyboard's
 * menu key (and Shift+F10) may give none, so the menu then hangs from the element.
 */
export function contextMenuAnchor(event: MouseEvent): ContextMenuAnchor {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY }
  const box = event.currentTarget.getBoundingClientRect()
  return { x: box.left + 8, y: box.bottom }
}

/**
 * A right-click menu. The host keeps the anchor in state and mounts this while it
 * is set; the rows inside are the ordinary `DropdownMenu*` ones, submenus included.
 *
 * It takes focus when it opens. Arrow keys, Home, End and typing move through it,
 * Right and Left open and close a submenu, Escape closes, and focus goes back to
 * where it was. It also closes on an outside press, a scroll behind it or a resize.
 */
export function ContextMenu({
  anchor,
  onClose,
  label,
  className,
  children,
  ...props
}: {
  anchor: ContextMenuAnchor
  onClose: () => void
  /** What the menu acts on: "Tab actions". */
  label: string
} & Omit<
  ComponentProps<typeof DropdownMenuContent>,
  'anchor' | 'aria-label' | 'align' | 'side'
>): JSX.Element {
  // Focus goes back to whatever had it, which a right-click may not have moved.
  const [before] = useState(() => document.activeElement)
  const close = useRef(onClose)
  close.current = onClose

  // The menu hangs from a point, so it cannot follow a row that scrolls away.
  useEffect(() => {
    const onScroll = (event: Event): void => {
      const inside =
        event.target instanceof Element && event.target.closest('[data-slot^="dropdown-menu"]')
      if (!inside) close.current()
    }
    const onResize = (): void => close.current()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <DropdownMenu open modal={false} onOpenChange={(open) => !open && onClose()}>
      {/* The point the menu hangs from. It has to be a real trigger: without one,
          Base UI 1.5 takes a submenu for a sibling and closes the menu under it. */}
      <DropdownMenuTrigger
        nativeButton={false}
        tabIndex={-1}
        aria-hidden="true"
        render={<span />}
        className="pointer-events-none fixed size-0"
        style={{ left: anchor.x, top: anchor.y }}
      />
      <DropdownMenuContent
        {...props}
        side="bottom"
        align="start"
        sideOffset={0}
        aria-label={label}
        aria-labelledby={undefined}
        finalFocus={() =>
          before instanceof HTMLElement && before !== document.body && before.isConnected
            ? before
            : false
        }
        className={cn('w-max max-w-80 min-w-[196px]', className)}
        // The host opened this on contextmenu; a second one belongs to nobody.
        onContextMenu={(event) => event.preventDefault()}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the menu acts on, named at its top: TASK · POD-12. */
export function ContextMenuHeading({
  children,
  detail,
}: {
  children: ReactNode
  detail?: ReactNode
}): JSX.Element {
  return (
    <div role="presentation" className={cn(MENU_HEADER, 'mb-1.5 px-[5px]')}>
      <span>{children}</span>
      {detail && (
        <span className={cn(MENU_HEADER_REF, 'min-w-0 truncate tabular-nums normal-case')}>
          {detail}
        </span>
      )}
    </div>
  )
}

/** Rows under a rule, named when the group needs a name. */
export function ContextMenuSection({
  label,
  children,
}: {
  label?: string
  children: ReactNode
}): JSX.Element {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {label && <DropdownMenuLabel>{label}</DropdownMenuLabel>}
        {children}
      </DropdownMenuGroup>
    </>
  )
}
