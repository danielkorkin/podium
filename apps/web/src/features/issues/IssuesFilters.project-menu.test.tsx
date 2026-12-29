// @vitest-environment happy-dom

/** The Tasks view's Project filter: part of the Filter menu, several at once. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { FilterMenu } from './IssuesFilters'
import type { BoardFilter } from './issue-board-filter'

afterEach(cleanup)

const NOOP = (): void => {}
function Filter({
  paths = [],
  onFilter = NOOP,
}: {
  paths?: string[]
  onFilter?: (filter: BoardFilter) => void
}) {
  const [filter, setFilter] = useState<BoardFilter>({})
  const [shown, setShown] = useState<string[]>([])
  return (
    <FilterMenu
      filter={filter}
      onChange={(next) => {
        setFilter(next)
        onFilter(next)
      }}
      assignedTo="me"
      onAssignedTo={NOOP}
      showAgentTasks={false}
      onShowAgentTasks={NOOP}
      roster={undefined}
      count={0}
      projectPaths={shown}
      // The view reads the projects only once the menu is open.
      onOpenChange={(open) => open && setShown(paths)}
      onReset={NOOP}
    />
  )
}

const openProjects = async () => {
  fireEvent.click(screen.getByTestId('tasks-filter-trigger'))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Project' }))
}

it('says so when there are no projects', async () => {
  render(<Filter />)
  await openProjects()
  expect(await screen.findByRole('menuitem', { name: 'No projects' })).toBeTruthy()
})

it('takes several projects, and all of them again', async () => {
  const onFilter = vi.fn()
  render(<Filter paths={['/src/alpha', '/src/beta']} onFilter={onFilter} />)
  await openProjects()
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'alpha' }))
  expect(onFilter).toHaveBeenLastCalledWith({ projectPaths: ['/src/alpha'] })
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'beta' }))
  expect(onFilter).toHaveBeenLastCalledWith({ projectPaths: ['/src/alpha', '/src/beta'] })
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'alpha' }))
  expect(onFilter).toHaveBeenLastCalledWith({ projectPaths: ['/src/beta'] })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'All projects' }))
  expect(onFilter).toHaveBeenLastCalledWith({ projectPaths: undefined })
})
