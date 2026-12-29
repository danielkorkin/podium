import '@/test-support/mock-core-store-handle'
/**
 * The Git panel of a task (POD-223): it leads with everything the task changed since its parent
 * branch, says plainly when that cannot be told, and puts the agent's offer beside the diff.
 */
import { MachineQueryError } from '@podium/client-core/machine-queries'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type GitPanelIssue, GitPanelView } from './GitPanelView'

const A = 'a'.repeat(10)
const B = 'b'.repeat(10)
const TIP = 'c'.repeat(40)
const BASE = 'd'.repeat(40)
const ok = (output: string) => ({ ok: true, output })
const LIST = [
  `:000000 100644 ${A} ${B} A\tsrc/committed.ts`,
  `:100644 100644 ${A} 0000000000 M\tsrc/live.ts`,
  '7\t0\tsrc/committed.ts',
  '2\t1\tsrc/live.ts',
].join('\n')
const diffOf = (path: string, line = 'next') =>
  `diff --git a/${path} b/${path}\n@@ -1,1 +1,2 @@\n context\n+${line} of ${path}\n`

const reads = {
  gitStatus: vi.fn(async () => ok('## task/one\n M src/live.ts\n?? notes.md\n')),
  gitLog: vi.fn(async () =>
    ok(
      [
        `eeeeeee\t${'e'.repeat(40)}\t2026-08-18T09:00:00Z\tAda\tThe task’s own commit`,
        `fffffff\t${'f'.repeat(40)}\t2026-08-17T09:00:00Z\tAda\tSomething older`,
      ].join('\n'),
    ),
  ),
  gitCommitFiles: vi.fn(async () => ok('')),
  gitDiffFile: vi.fn(async () => ok('')),
  gitCommitDiffFile: vi.fn(async () => ok('')),
  readFileScoped: vi.fn(async () => ({ ok: true, content: 'note\n' })),
  gitCommitOf: vi.fn(async (_: { ref: string }) => ok(TIP)),
  gitMergeBase: vi.fn(async (_: { sha: string }) => ok(BASE)),
  gitCommitCount: vi.fn(async () => ok('0')),
  gitSinceFiles: vi.fn(async () => ok(LIST)),
  gitSinceLog: vi.fn(async () =>
    ok(`eeeeeee\t${'e'.repeat(40)}\t2026-08-18T09:00:00Z\tAda\tThe task’s own commit`),
  ),
  gitSinceDiffFile: vi.fn(async ({ path }: { path: string }) => ok(diffOf(path))),
  checkpoints: vi.fn(async () => ({ checkpoints: [], working: false, merging: false })),
  sendChat: vi.fn(async (_: unknown): Promise<unknown> => ({})),
}
const rows = new Map<string, string>()
const listeners = new Set<(changed: ReadonlySet<string>) => void>()
const uiState = {
  get: (key: string) => rows.get(key) ?? null,
  set: (key: string, value: string | null) => {
    if (value === null) rows.delete(key)
    else rows.set(key, value)
    for (const notify of [...listeners]) notify(new Set([key]))
  },
  subscribe: (notify: (changed: ReadonlySet<string>) => void) => {
    listeners.add(notify)
    return () => {
      listeners.delete(notify)
    }
  },
}
vi.mock('@/app/store', () => ({
  readFixture: (sel: (s: unknown) => unknown) => sel({ ...reads, uiState }),
}))

const session = (over: object = {}) => ({
  sessionId: 's-1',
  archived: false,
  word: 'idle',
  ...over,
})
const OFFER = {
  message: 'Order status ready to merge',
  actions: [
    { label: 'Merge', prompt: 'merge it please' },
    { label: 'Send back', prompt: 'please change', input: true },
  ],
  createdAt: '2026-08-18T09:00:00.000Z',
}
const task = (over: object = {}, sessions: object[] = []): GitPanelIssue =>
  ({
    id: 'issue-1',
    branch: 'task/one',
    parentBranch: 'main',
    worktreePath: '/w/one',
    sessions: { ready: sessions },
    ...over,
  }) as unknown as GitPanelIssue
const panel = (issue: GitPanelIssue) => render(<GitPanelView cwd="/w/one" issue={issue} />)
const summary = () => screen.findByTestId('all-changes')

beforeEach(() => rows.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('all changes in a task', () => {
  it('counts committed, uncommitted and new files against the parent branch', async () => {
    panel(task())
    await screen.findByRole('button', { name: 'Open all changes' })
    const lead = await summary()
    expect(lead.textContent).toContain('3 files changed since main')
    expect(lead.textContent).toContain('+9')
    expect(lead.textContent).toContain('−1')
    expect(lead.textContent).toContain('1 new or binary file is not in the line count')
    expect(reads.gitCommitOf).toHaveBeenCalledWith(expect.objectContaining({ ref: 'main' }))
    expect(reads.gitSinceFiles).toHaveBeenCalledWith(expect.objectContaining({ sha: BASE }))

    // The task's commits have their own list; the older one is folded away.
    const commits = screen.getByTestId('task-commits')
    expect(within(commits).getByText('The task’s own commit')).toBeTruthy()
    expect(screen.queryByText('Something older')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Earlier history of this folder' }))
    expect(screen.getByText('Something older')).toBeTruthy()
    expect(screen.getAllByText('The task’s own commit')).toHaveLength(1)
  })

  it('says when the parent moved on and when an agent is still working', async () => {
    reads.gitCommitCount.mockResolvedValueOnce(ok('4'))
    panel(task({}, [session({ word: 'working' })]))
    expect(await screen.findByText(/4 newer commits/)).toBeTruthy()
    expect(screen.getByText('An agent is still working, so this may still grow.')).toBeTruthy()
  })

  it.each([
    ['no parent branch', { parentBranch: null }, /no parent branch/],
    [
      'a removed folder',
      { worktreePath: null },
      /folder was removed, so its files are not here to compare\. Its commits are on task\/one/,
    ],
    [
      'a removed folder of merged work',
      { worktreePath: null, landedAt: '2026-08-18T09:00:00Z' },
      /Already merged into main\. This task's folder was removed/,
    ],
    ['a shared folder', { gitState: { shared: true } }, /shared with other work/],
  ])('says so for %s, and asks for no comparison', async (_name, over, words) => {
    panel(task(over))
    expect(await screen.findByText(words)).toBeTruthy()
    expect(reads.gitSinceFiles).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Open all changes' })).toBeNull()
    expect(screen.queryByText(/Nothing has changed/)).toBeNull()
  })

  it('says merged work is merged, not that nothing changed', async () => {
    reads.gitSinceFiles.mockResolvedValueOnce(ok(''))
    reads.gitSinceLog.mockResolvedValueOnce(ok(''))
    reads.gitStatus.mockResolvedValueOnce(ok('## task/one\n'))
    panel(task({ landedAt: '2026-08-18T09:00:00Z' }))
    await waitFor(async () =>
      expect((await summary()).textContent).toContain('Already merged into main'),
    )
  })

  it('tells an older Podium apart, and still shows what is not committed', async () => {
    reads.gitMergeBase.mockRejectedValueOnce(new MachineQueryError('invalid', 'bad request'))
    panel(task())
    expect(await screen.findByText(/runs an older Podium\. Update it/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /^modified,.*src\/live\.ts/ })).toBeTruthy()
    // A new file reads as new, in letter and in words.
    const fresh = screen.getByRole('button', { name: /^new, not tracked by git yet,.*notes\.md/ })
    expect(fresh.textContent).toMatch(/^N/)
    expect(screen.getByText('Something older')).toBeTruthy()
  })

  it('shows a git failure in place, with a way to try again', async () => {
    reads.gitSinceFiles.mockRejectedValueOnce(
      new MachineQueryError('result-too-large', 'The answer is too large to show.'),
    )
    panel(task())
    expect(await screen.findByText('The answer is too large to show.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /again/i }))
    expect(await screen.findByRole('button', { name: 'Open all changes' })).toBeTruthy()
  })
})

const openAll = async (issue: GitPanelIssue) => {
  const view = panel(issue)
  await userEvent.click(await screen.findByRole('button', { name: 'Open all changes' }))
  const sheet = await screen.findByTestId('diff-sheet')
  await screen.findByText('next of src/committed.ts')
  return { ...view, sheet }
}

describe('the diff of a whole task', () => {
  it('reads each file against the common commit', async () => {
    const { sheet } = await openAll(task())
    expect(sheet.textContent).toContain('since main')
    expect(reads.gitSinceDiffFile).toHaveBeenCalledWith(
      expect.objectContaining({ sha: BASE, path: 'src/committed.ts' }),
    )
    expect(reads.gitDiffFile).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Next file' }))
    expect(await screen.findByText('next of src/live.ts')).toBeTruthy()
  })

  it('remembers a viewed file, and forgets it once the file changed', async () => {
    const first = await openAll(task())
    await userEvent.keyboard('v')
    expect(await screen.findByText('1 of 3 viewed')).toBeTruthy()
    await userEvent.keyboard('j')
    await screen.findByText('next of src/live.ts')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Viewed' }))
    expect(await screen.findByText('2 of 3 viewed')).toBeTruthy()
    first.unmount()

    // Opened again: both marks hold, the uncommitted file after it was read again.
    const second = await openAll(task())
    expect(await screen.findByText('2 of 3 viewed')).toBeTruthy()
    second.unmount()

    reads.gitSinceDiffFile.mockImplementation(async ({ path }) =>
      ok(diffOf(path, path === 'src/live.ts' ? 'edited' : 'next')),
    )
    await openAll(task())
    await waitFor(() =>
      expect(reads.gitSinceDiffFile).toHaveBeenLastCalledWith(
        expect.objectContaining({ path: 'src/live.ts' }),
      ),
    )
    expect(await screen.findByText('1 of 3 viewed')).toBeTruthy()
  })

  it('holds the comparison while it is open, until the reader takes the new one', async () => {
    const { rerender } = await openAll(task())
    reads.gitMergeBase.mockResolvedValue(ok('9'.repeat(40)))
    await userEvent.click(screen.getByRole('button', { name: 'Read the files again' }))
    rerender(<GitPanelView cwd="/w/one" issue={task()} />)
    const take = await screen.findByRole('button', { name: 'Show the new comparison' })
    await userEvent.click(take)
    await waitFor(() =>
      expect(reads.gitSinceDiffFile).toHaveBeenCalledWith(
        expect.objectContaining({ sha: '9'.repeat(40) }),
      ),
    )
    reads.gitMergeBase.mockResolvedValue(ok(BASE))
  })
})

describe('the decision beside the diff', () => {
  it('answers the newest waiting offer the way the chat does', async () => {
    await openAll(
      task({}, [
        session({ sessionId: 's-old', offer: { ...OFFER, createdAt: '2026-08-01T09:00:00.000Z' } }),
        session({ offer: OFFER }),
        session({ sessionId: 's-gone', archived: true, offer: OFFER }),
      ]),
    )
    const decision = screen.getByTestId('task-decision')
    expect(decision.textContent).toContain('Another agent on this task is waiting too.')
    await userEvent.click(within(decision).getByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(reads.sendChat).toHaveBeenCalledTimes(1))
    expect(reads.sendChat).toHaveBeenCalledWith({
      sessionId: 's-1',
      text: 'merge it please',
      wake: false,
    })
  })

  it('keeps the offer when the send fails, and says sent only when it was', async () => {
    reads.sendChat.mockRejectedValueOnce(new Error('offline'))
    await openAll(task({}, [session({ offer: OFFER })]))
    const decision = screen.getByTestId('task-decision')
    await userEvent.click(within(decision).getByRole('button', { name: 'Merge' }))
    expect(await within(decision).findByText(/Could not send this action/)).toBeTruthy()
    expect(within(decision).queryByText('Sent to the agent.')).toBeNull()
    await userEvent.click(within(decision).getByRole('button', { name: 'Merge' }))
    expect(await within(decision).findByText('Sent to the agent.')).toBeTruthy()
  })

  it('offers nothing to press when the agent has not asked', async () => {
    await openAll(task({}, [session()]))
    const decision = screen.getByTestId('task-decision')
    expect(decision.textContent).toBe('The agent has not asked for a decision.')
    expect(within(decision).queryByRole('button')).toBeNull()
  })
})
