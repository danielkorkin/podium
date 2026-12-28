// @vitest-environment happy-dom
/** The project GitHub sheet on a device that only holds its records. */
import { repositoryCheckouts } from '@podium/client-core/test-support/machine-records'
import { headerEntities } from '@podium/client-graph/header-entities'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { newTaskRequest } from '@/features/issues/open-new-task'
import { mountOnEmptyDevice, putIssueWithBodies } from '@/test-support/empty-device'
import type { ProjectGitHubTarget } from './open-project-github'
import { openProjectGitHub } from './open-project-github'
import { ProjectGitHubHost } from './ProjectGitHubHost'

const REPO = 'https://github.com/acme/widgets'
const github = vi.hoisted(() => ({
  pulls: vi.fn(),
  pull: vi.fn(),
  pullDiff: vi.fn(),
  issues: vi.fn(),
  issue: vi.fn(),
  branches: vi.fn(),
}))
vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)
vi.mock('@podium/client-core/react', async (original) => {
  const hooks = await (await import('@/test-support/empty-device')).emptyDeviceCoreHooks(
    await original<typeof import('@podium/client-core/react')>(),
  )
  return { ...hooks, useCommands: () => ({ github }) }
})
vi.mock('@/lib/use-checkout-signal', () => ({ useCheckoutSignal: () => undefined }))

const ready = { state: 'ready' }
const issue = (number: number) => ({
  number,
  title: `Broken export ${number}`,
  url: `${REPO}/issues/${number}`,
  state: 'open',
  author: 'octo',
  assignees: [],
  labels: [],
  updatedAt: '2026-12-01T00:00:00Z',
  createdAt: '2026-12-01T00:00:00Z',
  body: 'It is empty.',
  truncated: false,
  comments: [],
  commentsTruncated: false,
})
beforeEach(() => {
  for (const command of Object.values(github)) command.mockReset()
  github.pulls.mockResolvedValue({ github: ready, pulls: [], more: false })
  github.issues.mockResolvedValue({ github: ready, issues: [issue(3), issue(4)], more: true })
  github.issue.mockImplementation(async ({ number }) => ({ github: ready, issue: issue(number) }))
  github.branches.mockResolvedValue({ branches: [], more: false })
})

async function open(target: Partial<ProjectGitHubTarget> = {}) {
  const mounted = await mountOnEmptyDevice(<ProjectGitHubHost />, {
    world: (server) => {
      server.put('repo', 'repo1', { id: 'repo1', name: 'widgets', prefix: 'WID' })
      for (const record of repositoryCheckouts(
        { path: '/r', repoId: 'repo1' as never, kind: 'repository', worktrees: [] },
        'm1',
      ))
        server.put('checkout', record.entityId, record.value as never)
      putIssueWithBodies(server, 'i1', {
        seq: 1,
        title: 'Fix the export',
        repoPath: '/r',
        repoId: 'repo1',
        githubIssueUrl: 'https://github.com/Acme/Widgets/issues/3',
      })
    },
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() =>
    openProjectGitHub({
      machineId: undefined,
      path: '/r',
      name: 'widgets',
      origin: 'git@github.com:acme/widgets.git',
      ...target,
    }),
  )
  await screen.findByRole('dialog')
  await mounted.untilIdle()
  return mounted
}

it('shows only branches for a project that is not on GitHub', async () => {
  await open({ origin: 'https://git.example.com/acme/widgets.git' })
  await screen.findByText('No local branches yet.')
  expect(screen.queryByRole('button', { name: 'Pull requests' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Issues' })).toBeNull()
  expect(github.pulls).not.toHaveBeenCalled()
})

it('opens the task an issue already has instead of starting it twice', async () => {
  const mounted = await open({ tab: 'issues', item: 3 })
  const action = await screen.findByRole('button', { name: 'Open task' })
  expect(screen.queryByRole('button', { name: 'Create task' })).toBeNull()
  fireEvent.click(action)
  expect(mounted.commands.setOpenIssueId).toHaveBeenCalledWith('i1')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('finds that task from another machine’s checkout of the same repository', async () => {
  const { pool } = await open({ tab: 'issues', item: 3, machineId: 'm2', path: '/work/widgets' })
  // The shell's repository list, which this screen does not mount.
  act(() =>
    headerEntities(pool).apply([
      {
        kind: 'repository',
        id: 'm2:/work/widgets',
        value: { path: '/work/widgets', repoId: 'repo1', machineId: 'm2', worktrees: [] } as never,
      },
    ]),
  )
  await screen.findByRole('button', { name: 'Open task' })
})

it('starts a task from an issue with its text quoted, and gives its place to the dialog', async () => {
  await open({ tab: 'issues', item: 4 })
  fireEvent.click(await screen.findByRole('button', { name: 'Create task' }))
  expect(newTaskRequest()).toMatchObject({
    repoPath: '/r',
    title: 'Broken export 4',
    description: `From GitHub issue acme/widgets#4 by octo:\n\n> It is empty.\n\n${REPO}/issues/4`,
    githubIssueUrl: `${REPO}/issues/4`,
  })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('says how to sign in, and checks again', async () => {
  github.pulls.mockResolvedValue({ github: { state: 'logged-out' }, pulls: [], more: false })
  await open()
  await screen.findByText('gh auth login')
  github.pulls.mockResolvedValue({ github: ready, pulls: [], more: false })
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  await screen.findByText('No open pull requests.')
})

it('says when a list is not whole and links to it', async () => {
  await open({ tab: 'issues' })
  await screen.findByText(/Only the newest are shown/)
  expect(screen.getByRole('link', { name: 'Open the list on GitHub' }).getAttribute('href')).toBe(
    `${REPO}/issues`,
  )
})

it('is driven from the keyboard, and Escape leaves one thing at a time', async () => {
  await open({ tab: 'issues' })
  const rows = async () =>
    within(await screen.findByRole('list')).getAllByRole('button') as HTMLElement[]
  const [first, second] = await rows()
  const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key })
  press('j')
  expect(document.activeElement).toBe(first)
  press('ArrowDown')
  expect(document.activeElement).toBe(second)
  press('k')
  fireEvent.click(document.activeElement as HTMLElement)
  await screen.findByRole('button', { name: 'Back' })
  press('/')
  const search = screen.getByRole('textbox')
  expect(document.activeElement).toBe(search)
  fireEvent.change(search, { target: { value: '4' } })
  // A letter typed in the search is text, not a move.
  press('j')
  expect(document.activeElement).toBe(search)
  press('Escape')
  expect((search as HTMLInputElement).value).toBe('')
  press('Escape')
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  press('Escape')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})
