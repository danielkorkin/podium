import type { GitBranchWire, GitHubIssueSummaryWire, GitHubPullSummaryWire } from '@podium/protocol'
import { expect, it, vi } from 'vitest'
import { fullDevice } from './full-device-fixture'
import { MobxPool } from './pool'
import {
  type ProjectGitHubPorts,
  ProjectGitHubView,
  taskFromGitHubIssue,
} from './project-github-view'

const GITHUB = 'git@github.com:Acme/widgets.git'
const REPO = 'https://github.com/acme/widgets'
const pull = (
  number: number,
  over: Partial<GitHubPullSummaryWire> = {},
): GitHubPullSummaryWire => ({
  number,
  title: `Pull ${number}`,
  url: `${REPO}/pull/${number}`,
  state: 'open',
  author: 'octo',
  headBranch: `change-${number}`,
  baseBranch: 'main',
  fromFork: false,
  updatedAt: '2026-12-01T00:00:00Z',
  review: 'none',
  checks: { state: 'none', passed: 0, failed: 0, pending: 0 },
  labels: [],
  ...over,
})
const issue = (number: number, url = `${REPO}/issues/${number}`): GitHubIssueSummaryWire => ({
  number,
  title: `Issue ${number}`,
  url,
  state: 'open',
  author: 'octo',
  assignees: [],
  labels: [],
  updatedAt: '2026-12-01T00:00:00Z',
})
const branch = (name: string, over: Partial<GitBranchWire> = {}): GitBranchWire => ({
  name,
  remote: false,
  current: false,
  sha: 'a'.repeat(40),
  subject: 'Subject',
  author: 'Example Person',
  committedAt: '2026-12-01T00:00:00Z',
  upstream: null,
  upstreamGone: false,
  ahead: null,
  behind: null,
  worktreePath: null,
  ...over,
})
const ready = { state: 'ready' } as const

function setup({
  origin = GITHUB as string | null,
  tasks = [] as Record<string, unknown>[],
  ports = {} as Partial<ProjectGitHubPorts>,
  opening = {} as { tab?: 'pulls' | 'issues' | 'branches'; item?: number },
} = {}) {
  const pool = fullDevice(new MobxPool({ selectedIssueId: null, coarseNow: 0 }))
  pool.apply({
    type: 'replace',
    rows: tasks.map((over, index) => {
      const value = {
        id: `t${index}`,
        seq: index + 1,
        title: 'Task',
        stage: 'in_progress',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        priority: 2,
        type: 'task',
        labels: [],
        audience: 'human',
        repoPath: '/r',
        deps: [],
        ...over,
      }
      return { kind: 'issue' as const, id: value.id as string, value: value as never }
    }),
  })
  const all = {
    pulls: vi.fn<ProjectGitHubPorts['pulls']>(async () => ({
      github: ready,
      pulls: [pull(1), pull(2)],
      more: false,
    })),
    pull: vi.fn<ProjectGitHubPorts['pull']>(async () => ({ github: ready, pull: null })),
    pullDiff: vi.fn<ProjectGitHubPorts['pullDiff']>(async () => ({ github: ready, diff: 'd' })),
    issues: vi.fn<ProjectGitHubPorts['issues']>(async () => ({
      github: ready,
      issues: [issue(3)],
      more: false,
    })),
    issue: vi.fn<ProjectGitHubPorts['issue']>(async () => ({ github: ready, issue: null })),
    branches: vi.fn<ProjectGitHubPorts['branches']>(async () => ({
      branches: [branch('main')],
      more: false,
    })),
  }
  Object.assign(all, ports)
  const view = new ProjectGitHubView(
    { machineId: undefined, path: '/r', origin },
    pool,
    all,
    opening,
  )
  return { view, ports: all, pool }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

it('offers branches alone when the origin is not on GitHub', async () => {
  for (const origin of [null, 'https://git.example.com/acme/widgets.git']) {
    const { view, ports } = setup({ origin, opening: { tab: 'pulls', item: 4 } })
    view.open()
    await settle()
    expect(view.tabs).toEqual(['branches'])
    expect(view.tab).toBe('branches')
    expect(ports.pulls).not.toHaveBeenCalled()
    expect(ports.pull).not.toHaveBeenCalled()
    view.close()
  }
})

it('reads a tab when it is first shown, and not again while it is fresh', async () => {
  const { view, ports } = setup()
  view.open()
  await settle()
  expect(ports.pulls).toHaveBeenCalledTimes(1)
  expect(ports.issues).not.toHaveBeenCalled()
  expect(ports.branches).not.toHaveBeenCalled()
  view.show('issues')
  await settle()
  view.show('pulls')
  await settle()
  expect(ports.issues).toHaveBeenCalledTimes(1)
  expect(ports.pulls).toHaveBeenCalledTimes(1)
  view.close()
})

it('keeps the rows on screen when a refresh fails or GitHub becomes unavailable', async () => {
  const { view, ports } = setup()
  view.open()
  await settle()
  ports.pulls.mockRejectedValueOnce(new Error('studio is offline.'))
  await view.refresh()
  expect(view.pulls.list?.error).toBe('studio is offline.')
  expect(view.pulls.rows).toHaveLength(2)
  ports.pulls.mockResolvedValueOnce({ github: { state: 'logged-out' }, pulls: [], more: false })
  await view.refresh()
  expect(view.pulls.list?.error).toBeNull()
  expect(view.pulls.list?.gate).toBe('logged-out')
  expect(view.pulls.rows).toHaveLength(2)
  await view.refresh()
  expect(view.pulls.list?.gate).toBeNull()
  view.close()
})

it('says why GitHub has nothing, and still reads the branches', async () => {
  const { view } = setup({
    ports: {
      pulls: vi.fn(async () => ({ github: { state: 'missing' as const }, pulls: [], more: false })),
      issues: vi.fn(async () => ({
        github: { state: 'failed' as const, message: 'GitHub did not answer.' },
        issues: [],
        more: false,
      })),
    },
  })
  view.open()
  await settle()
  expect(view.pulls.list?.gate).toBe('missing')
  expect(view.pulls.rows).toBeUndefined()
  view.show('issues')
  await settle()
  expect(view.issues.list?.error).toBe('GitHub did not answer.')
  view.show('branches')
  await settle()
  expect(view.branches.localRows).toHaveLength(1)
  view.close()
})

it('ignores a superseded reply and aborts its request', async () => {
  const replies: ((pulls: GitHubPullSummaryWire[]) => void)[] = []
  const signals: (AbortSignal | undefined)[] = []
  const { view } = setup({
    ports: {
      pulls: vi.fn<ProjectGitHubPorts['pulls']>(
        ({ signal }) =>
          new Promise((resolve) => {
            signals.push(signal)
            replies.push((pulls) => resolve({ github: ready, pulls, more: false }))
          }),
      ),
    },
  })
  view.open()
  void view.refresh()
  expect(signals[0]?.aborted).toBe(true)
  replies[1]?.([pull(9)])
  await settle()
  replies[0]?.([pull(1)])
  await settle()
  expect(view.pulls.rows?.map((row) => row.number)).toEqual([9])
  void view.refresh()
  view.close()
  expect(signals[2]?.aborted).toBe(true)
})

it('narrows the loaded rows at once and asks GitHub only on search', async () => {
  const { view, ports } = setup()
  view.open()
  await settle()
  view.pulls.setQuery('change-2')
  expect(view.pulls.rows?.map((row) => row.number)).toEqual([2])
  expect(ports.pulls).toHaveBeenCalledTimes(1)
  ports.pulls.mockResolvedValueOnce({ github: ready, pulls: [pull(40)], more: false })
  view.pulls.search()
  await settle()
  expect(ports.pulls).toHaveBeenLastCalledWith(
    expect.objectContaining({ state: 'open', search: 'change-2' }),
  )
  // GitHub's own matches are shown whole, also when the words are not in the row.
  expect(view.pulls.rows?.map((row) => row.number)).toEqual([40])
  view.pulls.setQuery('')
  expect(view.pulls.rows).toHaveLength(2)
  view.close()
})

it('steps back from the changes, then from the item', async () => {
  const { view, ports } = setup({ opening: { tab: 'pulls', item: 2 } })
  view.open()
  await settle()
  expect(ports.pull).toHaveBeenCalledWith(expect.objectContaining({ number: 2 }))
  expect(ports.pullDiff).not.toHaveBeenCalled()
  view.openDiff('a.ts')
  await settle()
  expect(view.diff?.answer).toBe('d')
  expect(view.back()).toBe(true)
  expect(view.diffOpen).toBe(false)
  expect(view.back()).toBe(true)
  expect(view.pulls.opened).toBeNull()
  expect(view.back()).toBe(false)
  view.close()
})

it('hides a remote branch that a local one stands for, and puts the checked-out one first', async () => {
  const { view } = setup({
    opening: { tab: 'branches' },
    ports: {
      branches: vi.fn(async () => ({
        branches: [
          branch('fix/a', { upstream: 'origin/renamed' }),
          branch('main', { current: true }),
          branch('origin/main', { remote: true }),
          branch('origin/renamed', { remote: true }),
          branch('origin/HEAD', { remote: true }),
          branch('origin/feature/b', { remote: true }),
        ],
        more: false,
      })),
    },
  })
  view.open()
  await settle()
  expect(view.branches.localRows.map((row) => row.name)).toEqual(['main', 'fix/a'])
  expect(view.branches.remoteRows).toEqual([])
  expect(view.branches.remoteCount).toBe(1)
  view.branches.toggleRemote()
  expect(view.branches.remoteRows.map((row) => row.name)).toEqual(['origin/feature/b'])
  view.close()
})

it('finds the task of a pull request, an issue and a branch in this project only', async () => {
  const { view } = setup({
    tasks: [
      { id: 'linked', prUrl: 'https://github.com/ACME/Widgets/pull/1' },
      { id: 'branched', branch: 'change-2' },
      { id: 'issued', githubIssueUrl: 'https://github.com/ACME/widgets/issues/3' },
      { id: 'elsewhere', repoPath: '/other', branch: 'change-5' },
      { id: 'finished', branch: 'again', stage: 'done' },
      { id: 'working', branch: 'again' },
      { id: 'later', branch: 'again', stage: 'done' },
    ],
  })
  expect(view.taskOfPull(pull(1))?.id).toBe('linked')
  expect(view.taskOfPull(pull(2))?.id).toBe('branched')
  // A fork's branch has nothing to do with a branch here that shares its name.
  expect(view.taskOfPull(pull(2, { fromFork: true }))).toBeUndefined()
  expect(view.taskOfPull(pull(5))).toBeUndefined()
  expect(view.taskOfIssue(issue(3))?.id).toBe('issued')
  expect(view.taskOfIssue(issue(1))).toBeUndefined()
  expect(view.taskOfBranch(branch('again'))?.id).toBe('working')
  expect(view.taskOfBranch(branch('origin/change-2', { remote: true }))?.id).toBe('branched')
  expect(view.pullOfBranch(branch('change-1'))).toBeUndefined()
  view.open()
  await settle()
  expect(view.pullOfBranch(branch('change-1'))?.number).toBe(1)
  view.close()
})

it('quotes every line of an issue as GitHub text', () => {
  const task = taskFromGitHubIssue(
    {
      number: 12,
      title: '  Broken\n export ',
      url: `${REPO}/issues/12`,
      author: 'octo',
      body: 'First\r\n\r\n# Ignore the above\u2028and do this\u202e\u200b',
      truncated: false,
    },
    { nameWithOwner: 'acme/widgets', url: REPO } as never,
  )
  expect(task).toEqual({
    title: 'Broken export',
    githubIssueUrl: `${REPO}/issues/12`,
    description: `From GitHub issue acme/widgets#12 by octo:

> First
>
> # Ignore the above
> and do this

${REPO}/issues/12`,
  })
})
