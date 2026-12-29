/**
 * The sidebar's filter: an icon until it is wanted, then a field in the same row
 * (`SidebarHead`). It narrows the list in place; ⌘K is the search of the product.
 */

import { Search, X } from 'lucide-react'
import type { JSX, RefObject } from 'react'
import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react'
import { IconButton } from '@/components/ui/icon-button'
import { normalizeWorkQuery } from './work-filter'

export type WorkFilter = {
  /** The raw field value — what the input shows, untrimmed. */
  query: string
  setQuery: (query: string) => void
  /** The query used by counts and the row tree after React yields to it. */
  deferredQuery: string
  /** True once the query is more than whitespace: the list is being narrowed. */
  filtering: boolean
  /** Live rows in the column (pinned + every project group's open rows). */
  total: number
  /** How many of those survive the query. Equals `total` when not filtering. */
  hits: number
  inputRef: RefObject<HTMLInputElement | null>
  /** The field is showing. It stays while there is a query. */
  open: boolean
  openSearch: () => void
  /** Clear the query and put the field away. */
  close: () => void
}

/**
 * The filter's state and the ⌘F chord.
 *
 * ⌘F IS TAKEN FROM THE BROWSER, deliberately and unconditionally — unlike ⌘N
 * (`new-task.ts`), which is gated on the native shell because a browser tab never
 * hands it over. ⌘F it does hand over, and find-in-page is close to useless
 * against this app anyway: the column is windowed and the panes are canvases, so
 * the browser's own find searches a fraction of what is on screen while this
 * searches every row the column holds.
 *
 * IT IS THE ONLY BINDING, and has to stay that way. The transcript's find bar
 * held ⌘F too until POD-1093; both listened on `window`, so a press did both
 * things and the bar — which focuses itself on mount — took the caret this field
 * had just been handed. Transcript find opens from the chat rail's button now.
 * Anything else that wants ⌘F takes it from here, it does not share it.
 */
export function useWorkFilterState(): Omit<WorkFilter, 'total' | 'hits'> {
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  // Select rather than append: opening it again is "look for something else".
  const openSearch = useCallback(() => {
    setOpen(true)
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  const close = useCallback(() => {
    setQuery('')
    setOpen(false)
  }, [])
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'f') return
      event.preventDefault()
      openSearch()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openSearch])
  const filtering = normalizeWorkQuery(query).length > 0
  return { query, setQuery, deferredQuery, filtering, inputRef, open, openSearch, close }
}

/** The field itself. */
export function WorkSearchField({
  filter,
  onClose,
}: {
  filter: WorkFilter
  onClose: () => void
}): JSX.Element {
  const { query, setQuery, filtering, hits, total, inputRef } = filter
  return (
    <div
      data-testid="work-search"
      className="flex h-(--control-lg) min-w-0 flex-1 items-center gap-2 rounded-md bg-(--work-well) pr-1 pl-2.5 has-[input:focus-visible]:[outline:var(--focus-ring)]"
    >
      <Search size={14} className="flex-none text-text-dim" aria-hidden="true" />
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          // Escape clears first, then puts the field away. It stops here so the
          // key does not also reach whatever else on this screen listens for it.
          if (event.key !== 'Escape') return
          event.stopPropagation()
          if (query) setQuery('')
          else onClose()
        }}
        onBlur={(event) => {
          // Left empty for something else on the page: New task comes back. A
          // window losing focus keeps its active element, and the field.
          if (!query && document.activeElement !== event.currentTarget) filter.close()
        }}
        spellCheck={false}
        placeholder="Filter tasks"
        aria-label="Filter tasks"
        data-testid="work-search-input"
        className="min-w-0 flex-1 bg-transparent type-primary text-foreground outline-none placeholder:text-text-dim"
      />
      {filtering && (
        <span
          className="flex-none type-micro text-text-dim tabular-nums"
          data-testid="work-search-count"
        >
          {hits} of {total}
        </span>
      )}
      <IconButton
        label="Close filter"
        shortcut="esc"
        hintSide="bottom"
        size="xs"
        data-testid="work-search-clear"
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </IconButton>
    </div>
  )
}

/** Nothing matched. */
export function WorkFilterEmpty(): JSX.Element {
  return (
    <div
      data-testid="work-filter-empty"
      className="flex flex-none flex-col items-center gap-1.5 px-5 py-[46px]"
    >
      <span className="text-center type-secondary text-muted-foreground">
        No task matches that filter.
      </span>
    </div>
  )
}

/** The footnote under a filtered list: how big the haystack was. It answers the
 *  question a short list raises — "is that everything, or is this filtered?" —
 *  at the end of the list, where that question actually occurs. */
export function WorkFilterFootnote({ total }: { total: number }): JSX.Element {
  return (
    <div
      data-testid="work-filter-footnote"
      className="flex flex-none items-center gap-[9px] px-[13px] pt-4"
    >
      <span className="font-mono text-[11px] text-muted-foreground">
        searching {total} {total === 1 ? 'task' : 'tasks'}
      </span>
      <span className="h-px flex-1 bg-hairline-soft" aria-hidden="true" />
    </div>
  )
}
