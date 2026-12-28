import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NewTaskHost } from './NewTaskHost'
import { closeNewTask, openNewTask } from './open-new-task'

vi.mock('./NewIssueDialog', () => ({
  NewIssueDialog: ({ initial, onClose }: { initial: { title: string }; onClose: () => void }) => (
    <button type="button" onClick={onClose}>
      {initial.title}
    </button>
  ),
}))

afterEach(() => {
  act(closeNewTask)
  cleanup()
})

it('shows the dialog filled in only after it is asked for, and drops it on close', async () => {
  const { container } = render(<NewTaskHost />)
  expect(container.innerHTML).toBe('')
  act(() => openNewTask({ repoPath: '/r', title: 'First', description: '' }))
  await screen.findByRole('button', { name: 'First' })
  // A second request replaces the first form rather than keeping its text.
  act(() => openNewTask({ repoPath: '/r', title: 'Second', description: '' }))
  const second = await screen.findByRole('button', { name: 'Second' })
  expect(screen.queryByRole('button', { name: 'First' })).toBeNull()
  act(() => second.click())
  expect(container.innerHTML).toBe('')
})
