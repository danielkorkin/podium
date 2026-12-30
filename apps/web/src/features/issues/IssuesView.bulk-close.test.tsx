import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import '@/test-support/mock-core-store-handle'
// @vitest-environment happy-dom

/**
 * The board's bulk status bar closes a whole SELECTION (POD-1126). Every other
 * close in the app asks first; this one used to fire on the pick, which made a
 * mis-picked "Done" over twelve rows the one close nothing could catch.
 */
import { asSessionId, type SessionMeta } from '@podium/model/browser'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssue } from '@/lib/test-issue'
import { IssuesView } from './IssuesView'

const closeIssue = vi.fn(async () => {})
const updateIssue = vi.fn(async () => {})
const deleteIssue = vi.fn(async () => {})
const setOpenIssueId = vi.fn()

/** The real bar opens a Base UI menu to reach the terminal picks. This test is
 *  about what the HOST does with the pick, so the bar is reduced to the pick
 *  itself — the menu's own contents are `issueStatusMenuEntries`' business. */
vi.mock('./IssuesFilters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./IssuesFilters')>()
  return {
    ...actual,
    BulkBar: ({
      count,
      onStatus,
      onDelete,
    }: {
      count: number
      onStatus: (value: string) => void
      onDelete: () => void
    }): JSX.Element => (
      <div>
        <button type="button" onClick={() => onStatus('close:done')}>
          bulk done ({count})
        </button>
        <button type="button" onClick={() => onStatus('stage:review')}>
          bulk review
        </button>
        <button type="button" onClick={onDelete}>
          bulk delete
        </button>
      </div>
    ),
  }
})

const working: SessionMeta = {
  sessionId: asSessionId('agent'),
  issueId: 'a',
  agentKind: 'claude-code',
  title: 'POD-1126-A',
  cwd: '/r/wt',
  status: 'live',
  machineId: 'host',
  agentState: { state: 'working' },
  createdAt: 't',
  updatedAt: 't',
  unread: false,
  archived: false,
} as unknown as SessionMeta

const issues = [
  makeIssue({
    id: 'a',
    seq: 1,
    displayRef: 'POD-1',
    title: 'Still running',
    stage: 'in_progress',
    memberSessionIds: ['agent'],
  }),
  makeIssue({ id: 'b', seq: 2, displayRef: 'POD-2', title: 'Nothing pending', stage: 'review' }),
]

vi.mock('@/app/store', () => {
  // Built per read, not once: `vi.mock` is hoisted above every const in this
  // file, so a store captured at factory time would close over undefined spies.
  const store = () => ({
    openIssueId: null,
    setOpenIssueId,
    trpc: { issues: { promote: { mutate: vi.fn(async () => {}) } } },
    updateIssue,
    setIssueLabels: vi.fn(async () => {}),
    deleteIssue,
    closeIssue,
    issues,
    sessions: [working],
    machines: [{ id: 'host', name: 'Host', online: true }],
    // Display options are replicated; a client without the collection falls back
    // to the defaults, which is the board layout this test selects cards on.
    uiState: undefined,
  })
  return {
    readFixture: (select: (s: unknown) => unknown) => select(store()),
  }
})

function selectBoth(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Select POD-1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Select POD-2' }))
}

afterEach(() => {
  cleanup()
  closeIssue.mockClear()
  updateIssue.mockClear()
  deleteIssue.mockClear()
  setOpenIssueId.mockClear()
})

describe('board bulk close guard (POD-1126)', () => {
  it('asks before closing a selection an agent still works in', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    selectBoth()
    fireEvent.click(screen.getByRole('button', { name: /bulk done \(2\)/ }))

    expect(closeIssue).not.toHaveBeenCalled()
    // A working agent is all there is to say, so it is one question and no list.
    expect(screen.getByText(/An agent is still working on these tasks/)).toBeTruthy()
    expect(screen.queryByTestId('issue-bulk-close-concerns')).toBeNull()
  })

  it('closes every selected task with the picked ending once confirmed', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    selectBoth()
    fireEvent.click(screen.getByRole('button', { name: /bulk done/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Close and stop' }))

    expect(closeIssue.mock.calls).toEqual([
      ['a', 'done'],
      ['b', 'done'],
    ])
  })

  it('closes nothing when the guard is declined', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    selectBoth()
    fireEvent.click(screen.getByRole('button', { name: /bulk done/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(closeIssue).not.toHaveBeenCalled()
  })

  // POD-1278. A selection of one is handed to the SINGLE-issue dialog, so it
  // follows the single-issue rule: the guard rises only when it has something to
  // name. The batch above keeps its dialog either way — its headline carries a
  // count of what is about to close.
  it('closes a lone tidy task on the press, with no guard in between', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Select POD-2' }))
    fireEvent.click(screen.getByRole('button', { name: /bulk done \(1\)/ }))

    expect(closeIssue.mock.calls).toEqual([['b', 'done']])
    expect(screen.queryByText('Close this task?')).toBeNull()
  })

  it('still asks about a lone task that holds work', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    fireEvent.click(screen.getByRole('button', { name: 'Select POD-1' }))
    fireEvent.click(screen.getByRole('button', { name: /bulk done \(1\)/ }))

    expect(closeIssue).not.toHaveBeenCalled()
    expect(screen.getByText(/An agent is still working on this/)).toBeTruthy()
  })

  it('leaves the reversible lane arm immediate', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    selectBoth()
    fireEvent.click(screen.getByRole('button', { name: /bulk review/ }))

    expect(screen.queryByTestId('issue-bulk-close-concerns')).toBeNull()
    expect(updateIssue.mock.calls).toEqual([
      ['a', { stage: 'review' }],
      ['b', { stage: 'review' }],
    ])
  })
})

/** Drag a card by its handle and let it go over a stage's column. */
function dropOn(id: string, stage: string): void {
  const handle = document.querySelector(`[data-issue-id="${id}"]`)?.parentElement as HTMLElement
  // happy-dom has no pointer capture.
  Object.assign(handle, { setPointerCapture: () => {}, hasPointerCapture: () => false })
  const column = document.querySelector(`[data-kanban-column="${stage}"]`)
  const at = vi.spyOn(document, 'elementFromPoint').mockReturnValue(column)
  const send = (target: Element | Window, type: string, x: number): void => {
    fireEvent(
      target,
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: x,
        pointerId: 7,
      }),
    )
  }
  send(handle, 'pointerdown', 10)
  send(window, 'pointermove', 60)
  send(window, 'pointerup', 60)
  at.mockRestore()
}

describe('every way to Done on the board asks alike (POD-219)', () => {
  it('asks when a card with a working agent is dropped on Done, and leaves it there on cancel', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    dropOn('a', 'done')

    expect(screen.getByText(/An agent is still working on this/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(closeIssue).not.toHaveBeenCalled()
    expect(updateIssue).not.toHaveBeenCalled()
    const column = document.querySelector('[data-kanban-column="in_progress"]')
    expect(column?.querySelector('[data-issue-id="a"]')).toBeTruthy()
  })

  it('closes a tidy card on the drop, and moves one between open columns as before', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    dropOn('b', 'done')
    dropOn('a', 'planning')

    expect(closeIssue.mock.calls).toEqual([['b', 'done']])
    expect(updateIssue.mock.calls).toEqual([['a', { stage: 'planning' }]])
  })

  it('asks when Done is picked from the s menu', async () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 's' })
    fireEvent.click(await screen.findByRole('menuitem', { name: /Done/ }))

    expect(await screen.findByText(/An agent is still working on this/)).toBeTruthy()
    expect(closeIssue).not.toHaveBeenCalled()
    expect(updateIssue).not.toHaveBeenCalled()
  })

  it('does not open the task with an Enter meant for a menu or a button', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    enter.preventDefault()
    fireEvent(window, enter)
    expect(setOpenIssueId).not.toHaveBeenCalled()

    // Nor with the Enter that presses a focused button, such as Undo on a toast.
    const undo = document.body.appendChild(document.createElement('button'))
    undo.focus()
    expect(fireEvent.keyDown(undo, { key: 'Enter' })).toBe(true)
    expect(setOpenIssueId).not.toHaveBeenCalled()
    undo.remove()

    fireEvent.keyDown(window, { key: 'Enter' })
    expect(setOpenIssueId).toHaveBeenCalledWith('a')
  })
})

describe('board bulk delete', () => {
  const ask = (): void => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    selectBoth()
    fireEvent.click(screen.getByRole('button', { name: 'bulk delete' }))
  }

  it('says what goes, and deletes only once confirmed', async () => {
    ask()
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 tasks?' })
    expect(dialog.textContent).toContain('1 session')
    expect(deleteIssue).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteIssue.mock.calls).toEqual([['a'], ['b']]))
    // The selection went with the tasks, so the bar goes too.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'bulk delete' })).toBeNull())
  })

  it('keeps every task and the selection when declined', async () => {
    ask()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'bulk delete' })).toBeTruthy()
  })
})
