// @vitest-environment happy-dom
/** What a project's menu offers of its GitHub: by its own origin, on its own machine. */
import { headerEntities } from '@podium/client-graph/header-entities'
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import {
  OPEN_PROJECT_GITHUB_EVENT,
  type ProjectGitHubTarget,
} from '@/features/github/open-project-github'
import { mountOnEmptyDevice } from '@/test-support/empty-device'
import { ProjectFolderHeader } from './work-folders'

vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)

async function menuOf(origin: string | null | 'no-git'): Promise<string[]> {
  const { pool } = await mountOnEmptyDevice(
    <ProjectFolderHeader
      label="Widgets"
      count={1}
      collapsed={false}
      onToggle={vi.fn()}
      menu={{ onToggle: vi.fn(), repo: { path: '/r', repoId: 'repo1' } }}
    />,
  )
  if (origin !== 'no-git')
    act(() =>
      headerEntities(pool).apply([
        {
          kind: 'repository',
          id: 'm1:/r',
          value: {
            path: '/r',
            repoId: 'repo1',
            kind: 'repository',
            machineId: 'm1',
            ...(origin ? { originUrl: origin } : {}),
            worktrees: [],
          } as never,
        },
      ]),
    )
  fireEvent.click(screen.getByRole('button', { name: 'Widgets options' }))
  if (origin !== 'no-git') await screen.findByRole('menuitem', { name: 'Branches' })
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '')
}

it('offers pull requests, GitHub issues and branches for a project on GitHub', async () => {
  expect((await menuOf('https://github.com/acme/widgets.git')).slice(-4)).toEqual([
    'Pull requests',
    'GitHub issues',
    'Branches',
    'Base branch…',
  ])
  const opened: ProjectGitHubTarget[] = []
  window.addEventListener(
    OPEN_PROJECT_GITHUB_EVENT,
    (event) => opened.push((event as CustomEvent<ProjectGitHubTarget>).detail),
    { once: true },
  )
  fireEvent.click(screen.getByRole('menuitem', { name: 'GitHub issues' }))
  expect(opened).toEqual([
    {
      machineId: 'm1',
      path: '/r',
      name: 'Widgets',
      origin: 'https://github.com/acme/widgets.git',
      tab: 'issues',
    },
  ])
})

it.each([
  'git@gitlab.com:acme/widgets.git',
  null,
])('offers only branches for a git project at %s', async (origin) => {
  const items = await menuOf(origin)
  expect(items).toContain('Branches')
  expect(items).not.toContain('Pull requests')
  expect(items).not.toContain('GitHub issues')
})

it('offers nothing for a folder without git', async () => {
  const items = await menuOf('no-git')
  for (const name of ['Pull requests', 'GitHub issues', 'Branches'])
    expect(items).not.toContain(name)
})
