import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import '@/test-support/mock-core-store-handle'
// @vitest-environment happy-dom

/**
 * One cursor on the board (POD-263): the card with keyboard focus is the card
 * X, S and Enter act on, however it got there.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssue } from '@/lib/test-issue'
import { IssuesView } from './IssuesView'

const closeIssue = vi.fn(async () => {})
const updateIssue = vi.fn(async () => {})
const deleteIssue = vi.fn(async () => {})
const setOpenIssueId = vi.fn()

const issues = [
  makeIssue({ id: 'a', seq: 1, displayRef: 'POD-1', title: 'First', stage: 'in_progress' }),
  makeIssue({ id: 'b', seq: 2, displayRef: 'POD-2', title: 'Second', stage: 'review' }),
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
    sessions: [],
    // Display options are replicated; a client without the collection falls back
    // to the defaults, which is the board layout this test selects cards on.
    uiState: undefined,
  })
  return {
    readFixture: (select: (s: unknown) => unknown) => select(store()),
  }
})

const card = (id: string): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-issue-id="${id}"]`) as HTMLElement
const press = (key: string): boolean =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key })
const selected = (): (string | null)[] =>
  screen
    .queryAllByRole('button', { name: /^Deselect/ })
    .map((box) => box.getAttribute('aria-label'))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('the board has one cursor', () => {
  it('moves focus with the arrow keys, and lets go of both on Escape', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    press('ArrowDown')
    expect(document.activeElement).toBe(card('a'))
    press('ArrowRight')
    expect(document.activeElement).toBe(card('b'))
    press('Escape')
    expect(document.activeElement).toBe(document.body)
    press('x')
    expect(selected()).toEqual([])
  })

  it('acts on the card reached with Tab, not the one the arrows left', async () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    press('ArrowDown')
    const user = userEvent.setup()
    for (let i = 0; i < 12 && document.activeElement !== card('b'); i++) await user.tab()
    expect(document.activeElement).toBe(card('b'))

    press('x')
    expect(selected()).toEqual(['Deselect POD-2'])
    press('Enter')
    expect(setOpenIssueId).toHaveBeenCalledExactlyOnceWith('b')
    press('s')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Planning/ }))
    expect(updateIssue.mock.calls).toEqual([['b', { stage: 'planning' }]])
  })

  it('acts on a card focused by a press, without moving the board under it', () => {
    render(<IssuesView />, { wrapper: ConfirmProvider })
    press('ArrowDown')
    const matches = vi.spyOn(card('b'), 'matches').mockReturnValue(false)
    act(() => card('b').focus())
    matches.mockRestore()
    expect(card('b').className).not.toContain('ring-2')
    press('x')
    expect(selected()).toEqual(['Deselect POD-2'])
  })
})
