import '@/test-support/mock-core-store-handle'
/** The checkpoints open without the Git panel: list, preview, restore all and one file. */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { IssueViewModel } from '@/app/store'
import { IssueCheckpoints } from '../issues/issue-page/IssueCheckpoints'

const ID = '1790000000000-0a1b2c3d'
const checkpoints = vi.fn(async (_input: unknown) => ({
  checkpoints: [{ id: ID, at: '2026-08-18T09:00:00.000Z', reason: 'turn-end' }],
  working: false,
  merging: false,
}))
const checkpointDiff = vi.fn(async () => ({
  files: [{ path: 'src/live.ts', status: 'M' }],
  total: 1,
}))
const restoreFiles = vi.fn(async (_input: unknown) => {})
vi.mock('@podium/client-graph/write/await-effect', () => ({ heldEffect: () => undefined }))
vi.mock('@/app/store', () => ({
  readFixture: (sel: (s: unknown) => unknown) =>
    sel({
      checkpoints,
      checkpointDiff,
      restoreFiles,
      uiState: { get: () => null, set: () => {}, subscribe: () => () => {} },
    }),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const issue = (over: object = {}) =>
  ({ id: 'i1', worktreePath: '/r/.worktrees/1', machineId: 'laptop', ...over }) as IssueViewModel
const open = async () =>
  await userEvent.click(screen.getByRole('button', { name: 'Show checkpoints' }))

it('opens from the task’s page and restores all files or one', async () => {
  render(<IssueCheckpoints issue={issue()} />)
  // Nothing is asked of the machine before a person opens it.
  expect(checkpoints).not.toHaveBeenCalled()
  await open()
  await userEvent.click(await screen.findByRole('button', { name: /After a turn/ }))
  expect(checkpoints).toHaveBeenCalledWith(expect.objectContaining({ root: '/r/.worktrees/1' }))
  await userEvent.click(await screen.findByRole('button', { name: /Restore all files/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Restore all' }))
  await waitFor(() =>
    expect(restoreFiles).toHaveBeenLastCalledWith(
      expect.objectContaining({ root: '/r/.worktrees/1', checkpoint: ID }),
    ),
  )
})

it('is not offered on a task without a worktree', () => {
  render(<IssueCheckpoints issue={issue({ worktreePath: null })} />)
  expect(screen.queryByTestId('issue-checkpoints')).toBeNull()
})
