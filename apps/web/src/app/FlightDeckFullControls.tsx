import type { FullDeck, FullDeckFilter } from '@podium/client-graph/mission-full-deck'
import { observer } from '@podium/client-graph/react'
import { ChevronsDownUp, ChevronsUpDown, ListFilter, Search, X } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { deckNeedsLabel } from './MissionGauge'

/** Always in view. The two others are in the view menu, and join these while chosen. */
const FILTERS: readonly { id: FullDeckFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'needs-you', label: 'Needs you' },
]
const MENU_FILTERS: typeof FILTERS = [
  { id: 'active', label: 'Active' },
  { id: 'up-next', label: 'Up next' },
]

/** All, Needs you and search; the rest of the view behind one menu. Membership,
 * totals and every state transition belong to Full. */
export const FlightDeckFullControls = observer(function FlightDeckFullControls({
  full,
}: {
  full: FullDeck
}) {
  const searchId = useId()
  const ready = full.ready
  const screen = full.screen
  if (ready && !full.filterable) return null
  const counts = ready ? { ...full.counts, 'needs-you': full.needsYouCount } : null
  const folded = ready && full.allFolded
  const shown = [...FILTERS, ...MENU_FILTERS.filter(({ id }) => id === full.filter)]
  return (
    <div className="flight-full-controls">
      <div className="flight-full-filter-bar" aria-busy={!ready}>
        {/* biome-ignore lint/a11y/useSemanticElements: a toolbar of filter toggles, not a form fieldset */}
        <div className="flight-full-filters" role="group" aria-label="Task filters">
          {shown.map(({ id, label }) => (
            <Button
              key={id}
              type="button"
              variant="ghost"
              size="xs"
              className="flight-full-filter"
              aria-pressed={full.filter === id}
              title={id === 'needs-you' && counts?.[id] ? deckNeedsLabel(counts[id]) : undefined}
              disabled={!ready}
              onClick={() => full.setFilter(id)}
            >
              {label}
              <span
                className="flight-full-filter-count"
                data-tone={id === 'needs-you' && counts?.[id] ? 'needs-you' : undefined}
              >
                {counts ? counts[id] : '…'}
              </span>
            </Button>
          ))}
        </div>
        <div className="flight-full-tools">
          <IconButton
            size="xs"
            label="Search this mission"
            aria-expanded={screen.searchOpen}
            aria-controls={searchId}
            onClick={() => screen.toggleSearch()}
          >
            <Search aria-hidden />
          </IconButton>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              disabled={!ready}
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="View options"
                  title="View options"
                >
                  <ListFilter aria-hidden />
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-52">
              {MENU_FILTERS.map(({ id, label }) => (
                <DropdownMenuCheckboxItem
                  key={id}
                  closeOnClick
                  checked={full.filter === id}
                  onCheckedChange={(on) => full.setFilter(on ? id : 'all')}
                >
                  {label} {counts?.[id]}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                closeOnClick
                checked={full.showDone}
                onCheckedChange={(on) => full.setShowDone(on)}
              >
                Show done {counts?.done}
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem
                disabled={!ready || full.foldableIds.length === 0}
                onClick={() => full.foldAll()}
              >
                {folded ? <ChevronsUpDown aria-hidden /> : <ChevronsDownUp aria-hidden />}
                {folded ? 'Expand every branch' : 'Fold every branch'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div id={searchId} hidden={!screen.searchOpen} className="flight-full-search">
        {screen.searchOpen && (
          <>
            <Search size={13} aria-hidden />
            <input
              // biome-ignore lint/a11y/noAutofocus: the field exists only while searching
              autoFocus
              type="text"
              value={screen.query}
              placeholder="Task, session, agent or ref"
              aria-label="Search this mission"
              onChange={(event) => screen.setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  screen.closeSearch()
                }
              }}
            />
            {screen.query && (
              <IconButton size="xs" label="Clear search" onClick={() => screen.setQuery('')}>
                <X aria-hidden />
              </IconButton>
            )}
          </>
        )}
      </div>
    </div>
  )
})
