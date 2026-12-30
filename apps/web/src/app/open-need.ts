import { useUi } from '@podium/client-core/react'
import { type NeedsYouEntry, needsYou } from '@podium/client-graph/worklist/needs-you'
import { asIssueId } from '@podium/model/browser'
import { runInAction } from 'mobx'
import { useCallback, useEffect } from 'react'
import { toast } from 'sonner'
import { isApplePlatform } from '@/lib/mod-chord'
import { useWorklistPool } from './store-worklist-pool'

/** Go to what needs me: the agent that waits, the Overseer's place at its item, or the task when
 *  no agent does. */
export function openNeed(
  need: NeedsYouEntry,
  actions: {
    navigateToSession: (sessionId: string) => void
    setOpenIssueId: (id: ReturnType<typeof asIssueId>) => void
    openOverseer: (entryId: string | null) => void
  },
): void {
  if (need.sessionId !== null) actions.navigateToSession(need.sessionId)
  else if (need.overseerEntryId !== undefined) actions.openOverseer(need.overseerEntryId)
  else if (need.issueId !== null) actions.setOpenIssueId(asIssueId(need.issueId))
}

/**
 * Go to the next one who needs me, longest wait first and round again. Read
 * when it runs, so it follows the list and the screen as they are now.
 */
export function useNextNeed(): () => void {
  const pool = useWorklistPool()
  const ui = useUi()
  return useCallback(() => {
    const next =
      pool &&
      runInAction(() =>
        needsYou(pool).next(
          // Only what is on screen counts as "already here": from the board the
          // agent left behind in Work is still one to go to.
          ui.view === 'workspace'
            ? { sessionId: ui.paneA }
            : ui.view === 'issues'
              ? { issueId: ui.openIssueId }
              : ui.view === 'overseer'
                ? { overseerEntryId: ui.overseerEntryId }
                : {},
        ),
      )
    if (next) openNeed(next, ui)
    else toast('Nothing else needs you')
  }, [pool, ui])
}

/** ⌘J on Apple hardware. Alt+J elsewhere: Ctrl+J is a line break in a terminal. */
export function nextNeedShortcut(): string {
  return isApplePlatform() ? 'mod+j' : 'alt+j'
}

export function isNextNeedChord(
  event: Pick<KeyboardEvent, 'code' | 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): boolean {
  if (event.shiftKey || event.ctrlKey) return false
  if (event.code !== 'KeyJ' && event.key.toLowerCase() !== 'j') return false
  return isApplePlatform() ? event.metaKey && !event.altKey : event.altKey && !event.metaKey
}

/**
 * Taken before the page sees it, so it also works from a terminal and from a
 * message being written. A question that blocks the page keeps the keyboard.
 */
export function useNextNeedKey(goNext: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!isNextNeedChord(event)) return
      if (document.querySelector('[role="alertdialog"]')) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) goNext()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [goNext])
}
