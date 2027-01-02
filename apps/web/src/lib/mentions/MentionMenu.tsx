import { Check } from 'lucide-react'
import { Fragment, type JSX, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MENU_HINT, MENU_ITEM, MENU_PANEL, MENU_SECTION_LABEL } from '@/lib/menu-surface'
import { cn } from '@/lib/utils'
import { mentionMarkInto } from './mention-chip'
import type { MentionOption } from './mention-options'

export interface MenuAnchor {
  readonly left: number
  readonly top: number
  readonly bottom: number
}

const WIDTH = 380
const MAX_HEIGHT = 336
const MARGIN = 8

/** The `@` menu, at the word being typed. It never takes focus: the keys stay with the text. */
export function MentionMenu({
  anchor,
  options,
  activeId,
  label,
  onHover,
  onPick,
}: {
  anchor: MenuAnchor
  options: readonly MentionOption[]
  activeId: string
  label: string
  onHover: (id: string) => void
  onPick: (option: MentionOption) => void
}): JSX.Element {
  const listRef = useRef<HTMLDivElement | null>(null)
  // Opening under a still pointer, or scrolling by key, is not pointing at a row.
  const [pointed, setPointed] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: keep the highlighted row in view as it moves
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])

  const below = window.innerHeight - anchor.bottom - MARGIN * 2
  const above = anchor.top - MARGIN * 2
  const up = below < Math.min(MAX_HEIGHT, 220) && above > below
  const width = Math.min(WIDTH, window.innerWidth - MARGIN * 2)
  return createPortal(
    <div
      ref={listRef}
      id="mention-menu"
      role="listbox"
      aria-label={label}
      data-testid="mention-menu"
      className={cn('popup-motion fixed z-(--layer-menu) overflow-y-auto', MENU_PANEL)}
      style={{
        width,
        left: Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - width - MARGIN)),
        maxHeight: Math.max(120, Math.min(MAX_HEIGHT, up ? above : below)),
        ...(up ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }),
      }}
      // A press in the menu must not blur the field it writes to.
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={() => setPointed(true)}
    >
      {options.map((option, at) => (
        <Fragment key={option.id}>
          {option.group !== options[at - 1]?.group && (
            <div
              role="presentation"
              className={cn(
                'pb-[3px] uppercase',
                at > 0 ? 'pt-[9px]' : 'pt-[2px]',
                MENU_SECTION_LABEL,
              )}
            >
              {option.group}
            </div>
          )}
          <Row
            option={option}
            active={option.id === activeId}
            onHover={() => pointed && onHover(option.id)}
            onPick={() => onPick(option)}
          />
        </Fragment>
      ))}
    </div>,
    document.body,
  )
}

function Row({
  option,
  active,
  onHover,
  onPick,
}: {
  option: MentionOption
  active: boolean
  onHover: () => void
  onPick: () => void
}): JSX.Element {
  const { mark } = option
  const draw = useCallback(
    (holder: HTMLSpanElement | null) => {
      if (holder && mark) mentionMarkInto(holder, mark)
    },
    [mark],
  )
  return (
    <div
      id={`mention-${option.id}`}
      role="option"
      tabIndex={-1}
      aria-selected={active}
      data-pressable
      className={cn(MENU_ITEM, active && 'bg-wash text-text-strong')}
      onPointerMove={onHover}
      onClick={onPick}
      onKeyDown={undefined}
    >
      <span ref={draw} aria-hidden="true" className="mention-mark w-[18px] text-[15px]" />
      <span className="max-w-[62%] flex-none truncate">{option.label}</span>
      {option.detail && (
        <span className="min-w-0 flex-1 truncate text-text-dim">{option.detail}</span>
      )}
      {option.hint && <span className={MENU_HINT}>{option.hint}</span>}
      {option.current && (
        <Check size={13} aria-hidden="true" className="ml-auto flex-none text-text-dim" />
      )}
    </div>
  )
}
