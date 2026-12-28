// @vitest-environment happy-dom
/** The task page's pull request and GitHub issue rows, on a device that only holds its records. */
import { headerEntities } from '@podium/client-graph/header-entities'
import { checkoutRepositoryId } from '@podium/model/browser'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IssueViewModel } from '@/app/store'
import {
  OPEN_PROJECT_GITHUB_EVENT,
  type ProjectGitHubTarget,
} from '@/features/github/open-project-github'
import { mountOnEmptyDevice, putIssueWithBodies } from '@/test-support/empty-device'
import type { CollectionServer } from '../../../../../../packages/sync/src/conformance/collection-server'
import { IssueGitHub } from './IssueGitHub'

vi.mock(
  '@/app/store-worklist-pool',
  async () => (await import('@/test-support/empty-device')).emptyDevicePoolHooks,
)
vi.mock('@podium/client-core/react', async (original) =>
  (await import('@/test-support/empty-device')).emptyDeviceCoreHooks(
    await original<typeof import('@podium/client-core/react')>(),
  ),
)

const PR = 'https://github.com/acme/widgets/pull/7'
const GITHUB = 'git@github.com:Acme/widgets.git'

const task = (over: Record<string, unknown> = {}) =>
  ({
    id: 'i1',
    stage: 'review',
    closedReason: null,
    deletedAt: null,
    landedAt: null,
    repoPath: '/r',
    repoId: 'repo1',
    machineId: 'm1',
    branch: 'issue/1-search',
    parentBranch: 'main',
    worktreePath: '/r/.worktrees/issue-1',
    prUrl: null,
    githubIssueUrl: null,
    ...over,
  }) as unknown as IssueViewModel

/** The task on the server, with the pull request command it last ran, if any. */
const world =
  (command?: { status: string; error?: { code: string; message: string } }) =>
  (server: CollectionServer): void => {
    putIssueWithBodies(server, 'i1', { seq: 1, repoPath: '/r' })
    if (!command) return
    const now = new Date().toISOString()
    server.put('effect', 'eff_pr', {
      id: 'eff_pr',
      kind: 'issue.pr',
      target: { kind: 'issue', id: 'i1' },
      machineId: 'm1',
      input: {},
      cancelRequested: false,
      effect: command,
      createdBy: null,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    })
  }

/** The rows for one task, in a repository two machines hold at one path. */
async function show(
  over: Record<string, unknown>,
  options: {
    origin?: string
    command?: Parameters<typeof world>[0]
    answer?: (path: string) => unknown
  } = {},
) {
  const mounted = await mountOnEmptyDevice(<IssueGitHub issue={task(over)} busy={false} />, {
    world: world(options.command),
    ...(options.answer ? { answer: options.answer } : {}),
  })
  act(() =>
    headerEntities(mounted.pool).apply(
      ['m2', 'm1'].map((machineId) => ({
        kind: 'repository' as const,
        id: checkoutRepositoryId({ machineId, path: '/r' }),
        value: {
          path: '/r',
          repoId: 'repo1',
          kind: 'repository',
          machineId,
          originUrl: options.origin ?? GITHUB,
          worktrees: [],
        } as never,
      })),
    ),
  )
  return mounted
}

const pull = (over: Record<string, unknown> = {}) => ({
  number: 7,
  title: 'Faster search',
  url: PR,
  state: 'open',
  author: 'octo',
  headBranch: 'issue/1-search',
  baseBranch: 'main',
  fromFork: false,
  updatedAt: '2026-12-01T00:00:00Z',
  review: 'approved',
  checks: { state: 'failing', passed: 3, failed: 2, pending: 0 },
  labels: [],
  body: '',
  truncated: false,
  createdAt: '2026-12-01T00:00:00Z',
  mergedAt: null,
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  mergeable: 'yes',
  checkRuns: [],
  files: [],
  comments: [],
  commentsTruncated: false,
  ...over,
})
const answering = (answer: unknown) => (path: string) =>
  path === 'machineQueries.ask.query' ? { ok: true, answer } : undefined
const ready = (over?: Record<string, unknown>) =>
  answering({ github: { state: 'ready' }, pull: pull(over) })

const asked = (mounted: { requests: readonly { path: string }[] }) =>
  mounted.requests.filter((it) => it.path === 'machineQueries.ask.query')

const opened: ProjectGitHubTarget[] = []
const onOpen = (event: Event) => opened.push((event as CustomEvent<ProjectGitHubTarget>).detail)
const windowOpen = vi.fn()
beforeEach(() => {
  opened.length = 0
  window.addEventListener(OPEN_PROJECT_GITHUB_EVENT, onOpen)
  vi.stubGlobal('open', windowOpen)
})
afterEach(() => {
  window.removeEventListener(OPEN_PROJECT_GITHUB_EVENT, onOpen)
  windowOpen.mockClear()
})

describe('a task with a pull request', () => {
  it('shows its state, checks and review, asked once of the task’s machine', async () => {
    const mounted = await show({ prUrl: PR }, { answer: ready() })
    const row = await screen.findByTestId('issue-pull-request')
    await waitFor(() => expect(row.textContent).toBe('#7Open'))
    expect(screen.getByTestId('issue-pull-request-summary').textContent).toBe(
      '2 checks failingApproved',
    )
    expect(asked(mounted)).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({ machineId: 'm1', request: { cwd: '/r', number: 7 } }),
      }),
    ])
    // The project's own repository: the sheet opens, on the task's machine.
    fireEvent.click(row)
    expect(opened).toEqual([
      expect.objectContaining({ machineId: 'm1', path: '/r', tab: 'pulls', item: 7 }),
    ])
    const outside = screen.getByRole('link', { name: 'Open pull request on GitHub' })
    expect(outside.getAttribute('href')).toBe(PR)
    expect(outside.getAttribute('rel')).toContain('noopener')
  })

  it('says a merged one is merged, without its checks', async () => {
    await show(
      { prUrl: PR },
      {
        answer: ready({ state: 'merged' }),
      },
    )
    const row = await screen.findByTestId('issue-pull-request')
    await waitFor(() => expect(row.textContent).toBe('#7Merged'))
    expect(screen.queryByTestId('issue-pull-request-summary')).toBeNull()
  })

  it.each([
    ['the machine is offline', { ok: false, reason: 'machine-offline', message: '' }],
    ['gh is signed out', { ok: true, answer: { github: { state: 'logged-out' }, pull: null } }],
    [
      'another repository answers',
      {
        ok: true,
        answer: {
          github: { state: 'ready' },
          pull: pull({ url: 'https://github.com/acme/other/pull/7' }),
        },
      },
    ],
  ])('stays a working link when %s', async (_name, result) => {
    const mounted = await show(
      { prUrl: PR },
      {
        answer: (path) => (path === 'machineQueries.ask.query' ? result : undefined),
      },
    )
    await waitFor(() => expect(asked(mounted)).toHaveLength(1))
    await mounted.untilIdle()
    const row = screen.getByTestId('issue-pull-request')
    expect(row.textContent).toBe('#7')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(row)
    expect(opened).toHaveLength(1)
  })

  it('opens GitHub when the pull request is in another repository', async () => {
    const elsewhere = 'https://github.com/someone/else/pull/9'
    await show({ prUrl: elsewhere })
    fireEvent.click(await screen.findByTestId('issue-pull-request'))
    expect(opened).toEqual([])
    expect(windowOpen).toHaveBeenCalledWith(elsewhere, '_blank', 'noopener,noreferrer')
  })
})

describe('a task without a pull request', () => {
  const push = 'Push branch and create pull request'

  it('offers to create one, asks GitHub nothing, and pushes only when told to', async () => {
    const mounted = await show({})
    fireEvent.click(await screen.findByTestId('create-pull-request'))
    const items = await screen.findAllByRole('menuitem')
    expect(items[0]?.textContent).toContain('Create pull request')
    expect(items[1]?.textContent).toContain(push)
    expect(items[1]?.textContent).toContain('Pushes issue/1-search to Acme/widgets first.')
    expect(asked(mounted)).toEqual([])
    fireEvent.click(items[1]!)
    await waitFor(() =>
      expect(mounted.requests).toContainEqual({
        path: 'sync.submit.mutate',
        input: expect.objectContaining({
          command: 'effects.create',
          input: expect.objectContaining({
            kind: 'issue.pr',
            target: { kind: 'issue', id: 'i1' },
            input: { push: true },
          }),
        }),
      }),
    )
  })

  it('sends no push for the plain choice', async () => {
    const mounted = await show({})
    fireEvent.click(await screen.findByTestId('create-pull-request'))
    fireEvent.click((await screen.findAllByRole('menuitem'))[0]!)
    await waitFor(() =>
      expect(mounted.requests).toContainEqual({
        path: 'sync.submit.mutate',
        input: expect.objectContaining({ input: expect.objectContaining({ input: {} }) }),
      }),
    )
  })

  it('puts the push first once GitHub said the branch is not there', async () => {
    await show(
      {},
      {
        command: { status: 'failed', error: { code: 'not-pushed', message: '' } },
      },
    )
    const trigger = await screen.findByTestId('create-pull-request')
    await waitFor(() => expect(trigger.textContent).toBe('Push and create…'))
    fireEvent.click(trigger)
    expect((await screen.findAllByRole('menuitem'))[0]?.textContent).toContain(push)
  })

  it('is disabled while the command is on its way', async () => {
    await show(
      {},
      {
        command: { status: 'running' },
      },
    )
    const trigger = (await screen.findByTestId('create-pull-request')) as HTMLButtonElement
    await waitFor(() => expect(trigger.disabled).toBe(true))
  })

  it.each([
    ['the project is not on GitHub', 'git@gitlab.com:acme/widgets.git', {}],
    ['the project has no remote', '', {}],
    ['it has no branch', GITHUB, { branch: null }],
    ['it has no worktree', GITHUB, { worktreePath: null }],
    ['it landed', GITHUB, { landedAt: '2026-12-01T00:00:00Z' }],
    ['it is closed', GITHUB, { stage: 'done', closedReason: 'completed' }],
  ])('has no row when %s', async (_name, origin, over) => {
    const mounted = await show(
      { ...over, githubIssueUrl: 'https://github.com/a/b/issues/12' },
      { origin },
    )
    await screen.findByTestId('issue-github-issue')
    await mounted.untilIdle()
    expect(screen.queryByText('Pull request')).toBeNull()
    expect(asked(mounted)).toEqual([])
  })
})

it('names the GitHub issue a task was made from and opens it in the sheet', async () => {
  await show({ githubIssueUrl: 'https://github.com/acme/widgets/issues/12' })
  const row = await screen.findByTestId('issue-github-issue')
  expect(row.textContent).toBe('acme/widgets#12')
  await screen.findByTestId('create-pull-request')
  fireEvent.click(row)
  expect(opened).toEqual([expect.objectContaining({ tab: 'issues', item: 12 })])
})
