import { useCommands, useUi } from '@podium/client-core/react'
import { focusRefresh } from '@podium/client-graph/answer-refresh'
import {
  type IssueFilter,
  ProjectGitHubView,
  type PullFilter,
} from '@podium/client-graph/project-github-view'
import { observer } from '@podium/client-graph/react'
import { asMachineId, type IssueId } from '@podium/model/browser'
import { ExternalLink, RefreshCw, Search, X } from 'lucide-react'
import type { JSX, RefObject } from 'react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { AppSheet } from '@/app/AppSheet'
import { useWorklistPool } from '@/app/store-worklist-pool'
import { Button } from '@/components/ui/button'
import { useAgeNow } from '@/lib/clock-hooks'
import { useCheckoutSignal } from '@/lib/use-checkout-signal'
import { BranchList } from './BranchList'
import { GitHubIssueDetail, PullDetail } from './GitHubDetail'
import { GitHubIssueList, PullList } from './GitHubLists'
import { ListSkeleton } from './GitHubStates'
import { ProjectGitHubContext, useProjectGitHub } from './github-access'
import type { ProjectGitHubTab, ProjectGitHubTarget } from './open-project-github'
import { PullChanges } from './PullChanges'
import { useSheetKeys } from './sheet-keys'
import './project-github.css'

const TAB: Record<ProjectGitHubTab, string> = {
  pulls: 'Pull requests',
  issues: 'Issues',
  branches: 'Branches',
}
const PULL_FILTERS: readonly PullFilter[] = ['open', 'merged', 'closed']
const ISSUE_FILTERS: readonly IssueFilter[] = ['open', 'closed']

/** A project's pull requests, GitHub issues and branches, over the live shell. */
export function ProjectGitHubSheet({
  target,
  onClose,
}: {
  target: ProjectGitHubTarget
  onClose: () => void
}): JSX.Element {
  const pool = useWorklistPool()
  const ports = useCommands().github
  const ui = useUi()
  const machineId = target.machineId === undefined ? undefined : asMachineId(target.machineId)
  const checkoutSignal = useCheckoutSignal(machineId, target.path)
  const view = useMemo(
    () =>
      pool
        ? new ProjectGitHubView(
            { machineId, path: target.path, origin: target.origin },
            pool,
            { ...ports, focusSignal: focusRefresh, checkoutSignal },
            { tab: target.tab, item: target.item },
          )
        : undefined,
    [pool, ports, checkoutSignal, machineId, target],
  )
  useEffect(() => {
    view?.open()
    return () => view?.close()
  }, [view])

  const openTask = useCallback(
    (id: IssueId) => {
      ui.setOpenIssueId(id)
      ui.setView('issues')
      onClose()
    },
    [ui, onClose],
  )
  const access = useMemo(
    () => (view ? { view, target, openTask, close: onClose } : null),
    [view, target, openTask, onClose],
  )
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  useSheetKeys(view, rootRef, searchRef, onClose)

  const label = view?.repository ? `${target.name} on GitHub` : `${target.name} branches`
  return (
    <ProjectGitHubContext.Provider value={access}>
      <AppSheet
        label={label}
        testId="project-github-sheet"
        className="app-sheet-diff"
        title={
          <span className="pgh-title">
            {target.name}
            {view?.repository && (
              <a
                className="pgh-title-repo"
                href={view.repository.url}
                target="_blank"
                rel="noopener noreferrer"
                title="Open on GitHub"
              >
                {view.repository.nameWithOwner}
                <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </span>
        }
        toolbar={access && <Freshness />}
        onClose={onClose}
      >
        <div ref={rootRef} className="pgh">
          {access ? <SheetBody searchRef={searchRef} /> : <ListSkeleton />}
        </div>
      </AppSheet>
    </ProjectGitHubContext.Provider>
  )
}

const Freshness = observer(function Freshness(): JSX.Element {
  const { view } = useProjectGitHub()
  const { loading, current } = view
  const readAt = current?.readAt ?? null
  return (
    <span className="pgh-fresh">
      <span className="pgh-fresh-text" aria-live="polite">
        {loading ? 'Reading…' : readAt !== null && <UpdatedAge at={readAt} />}
      </span>
      <button
        type="button"
        data-pressable
        className="diff-sheet-tool"
        aria-label="Refresh"
        title="Refresh"
        disabled={loading}
        onClick={() => void view.refresh()}
      >
        <RefreshCw size={14} aria-hidden="true" />
      </button>
    </span>
  )
})
function UpdatedAge({ at }: { at: number }): string {
  const minutes = Math.floor(Math.max(0, useAgeNow(at) - at) / 60_000)
  if (minutes < 1) return 'Updated just now'
  return minutes < 60 ? `Updated ${minutes}m ago` : `Updated ${Math.floor(minutes / 60)}h ago`
}

const SheetBody = observer(function SheetBody({
  searchRef,
}: {
  searchRef: RefObject<HTMLInputElement | null>
}): JSX.Element {
  const { view } = useProjectGitHub()
  if (view.diffOpen) return <PullChanges />
  const reading = view.items !== null && view.items.opened !== null
  return (
    <>
      <Bar searchRef={searchRef} />
      <div className="pgh-panes" data-reading={reading || undefined}>
        <div key={view.tab} className="pgh-list">
          {view.tab === 'pulls' ? (
            <PullList />
          ) : view.tab === 'issues' ? (
            <GitHubIssueList />
          ) : (
            <BranchList />
          )}
        </div>
        {reading && (view.tab === 'pulls' ? <PullDetail /> : <GitHubIssueDetail />)}
      </div>
    </>
  )
})

function Segments<Value extends string>({
  label,
  values,
  value,
  text,
  onChange,
}: {
  label: string
  values: readonly Value[]
  value: Value
  text: (value: Value) => string
  onChange: (value: Value) => void
}): JSX.Element {
  return (
    <fieldset aria-label={label} className="settings-segmented">
      {values.map((option) => (
        <Button
          key={option}
          size="sm"
          variant="ghost"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
        >
          {text(option)}
        </Button>
      ))}
    </fieldset>
  )
}
const sentence = (word: string): string => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`

const Bar = observer(function Bar({
  searchRef,
}: {
  searchRef: RefObject<HTMLInputElement | null>
}): JSX.Element {
  const { view } = useProjectGitHub()
  const { tab, tabs, pulls, issues, branches, items } = view
  const searched = items ?? branches
  const what = tab === 'pulls' ? 'pull requests' : tab
  return (
    <div className="pgh-bar">
      {tabs.length > 1 && (
        <Segments
          label="Show"
          values={tabs}
          value={tab}
          text={(each) => TAB[each]}
          onChange={(each) => view.show(each)}
        />
      )}
      <form
        className="pgh-search"
        onSubmit={(event) => {
          event.preventDefault()
          items?.search()
        }}
      >
        <Search size={13} aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          value={searched.query}
          placeholder={`Search ${what}`}
          aria-label={`Search ${what}`}
          title={items ? 'Enter searches GitHub' : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => searched.setQuery(event.target.value)}
        />
        {searched.query !== '' && (
          <button
            type="button"
            data-pressable
            aria-label="Clear search"
            onClick={() => {
              searched.setQuery('')
              searchRef.current?.focus()
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </form>
      {tab === 'pulls' && (
        <Segments
          label="Pull request state"
          values={PULL_FILTERS}
          value={pulls.filter}
          text={sentence}
          onChange={(filter) => pulls.setFilter(filter)}
        />
      )}
      {tab === 'issues' && (
        <Segments
          label="Issue state"
          values={ISSUE_FILTERS}
          value={issues.filter}
          text={sentence}
          onChange={(filter) => issues.setFilter(filter)}
        />
      )}
    </div>
  )
})
