import type { ProjectGitHubView } from '@podium/client-graph/project-github-view'
import { type RefObject, useEffect } from 'react'

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/**
 * The sheet's keys. The row with focus is the cursor, so Enter is the row's own click. This
 * listens before the sheet frame does, because Escape first leaves the search and the item.
 */
export function useSheetKeys(
  view: ProjectGitHubView | undefined,
  root: RefObject<HTMLElement | null>,
  search: RefObject<HTMLInputElement | null>,
  close: () => void,
): void {
  useEffect(() => {
    if (!view) return
    const query = () => (view.items ?? view.branches).query
    const clear = () => (view.items ?? view.branches).setQuery('')
    const rows = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-pgh-row]') ?? [])]

    const move = (step: 1 | -1): boolean => {
      const all = rows()
      const focused = all.findIndex((row) => row.contains(document.activeElement))
      const from = focused >= 0 ? focused : all.findIndex((row) => row.ariaCurrent === 'true')
      const next =
        all[
          from < 0
            ? step > 0
              ? 0
              : all.length - 1
            : Math.max(0, Math.min(all.length - 1, from + step))
        ]
      next?.focus()
      next?.scrollIntoView?.({ block: 'nearest' })
      return next !== undefined
    }
    const leave = (): boolean => {
      if (view.diffOpen) view.back()
      else if (query()) clear()
      else if (view.items && view.items.opened !== null) {
        const number = view.items.opened
        view.back()
        // The list is whole again on the next frame; the reader is put back where they were.
        requestAnimationFrame(() =>
          rows()
            .find((row) => row.dataset.pghRow === String(number))
            ?.focus(),
        )
      } else close()
      return true
    }
    const handle = (event: KeyboardEvent): boolean => {
      if (event.key === 'Escape') return leave()
      const typing = isTyping(event.target)
      if (typing) {
        return event.key === 'ArrowDown' && event.target === search.current && move(1)
      }
      // The changes have their own j and k.
      if (view.diffOpen) return false
      if (event.key === '/') {
        search.current?.focus()
        search.current?.select()
        return search.current !== null
      }
      if (event.key === 'j') return move(1)
      if (event.key === 'k') return move(-1)
      const reading =
        event.target instanceof Element && event.target.closest('.pgh-detail') !== null
      if (reading) return false
      if (event.key === 'ArrowDown') return move(1)
      if (event.key === 'ArrowUp') return move(-1)
      return false
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      // Something opened over the sheet has these keys first.
      const sheet = root.current?.closest('[role="dialog"]')
      const target = event.target instanceof Element ? event.target : null
      if (target && target !== document.body && sheet && !sheet.contains(target)) return
      if (!handle(event)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [view, root, search, close])
}
