import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import '@/test-support/mock-core-store-handle'
// POD-3911: mount the current pool boundary, not an absent StoreProvider.
import '@/test-support/mock-pool-fixture'
import type { SessionView } from '@podium/client-core/session-values'
// @vitest-environment happy-dom

/**
 * The header's job is TRANSIENT URGENCY: needs-you and how many agents are
 * computing. Git state is the rail's, once (POD-635) — the header chip and the
 * rail's Branch section were showing the same branch, the same merge axis and
 * the same dirty count side by side.
 */

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssue } from '@/lib/test-issue'
import { IssueDetailHeader } from './IssueDetailHeader'

vi.mock('@/app/store', () => ({ readFixture: <T,>(read: (state: object) => T) => read({}) }))

const working = (id: string): SessionView =>
  ({
    sessionId: id,
    issueId: 'issue',
    agentKind: 'codex',
    name: `Agent ${id}`,
    status: 'live',
    archived: false,
    lastActiveAt: '2026-08-10T12:00:00.000Z',
    agentState: { phase: 'working', since: '2026-08-10T12:00:00.000Z', nativeSubagentCount: 0 },
  }) as unknown as SessionView

const renderHeader = (
  sessions: SessionView[] = [],
  commands: Record<string, unknown> = {},
  over: Parameters<typeof makeIssue>[0] = {},
): ReturnType<typeof render> =>
  render(
    <IssueDetailHeader
      issue={makeIssue({
        id: 'issue',
        branch: 'issue/628-bug-codex-terminal-reflow',
        worktreePath: '/repo/.worktrees/issue-628',
        gitState: {
          branch: 'issue/628-bug-codex-terminal-reflow',
          updatedAt: '2026-08-10T12:00:00.000Z',
          shared: false,
          dirtyFiles: 2,
        },
        ...over,
      })}
      repoName="podium"
      busy={false}
      commands={commands as never}
      targets={[]}
      sessions={sessions}
      onBack={vi.fn()}
      onNavigate={vi.fn()}
    />,
    { wrapper: ConfirmProvider },
  )

afterEach(cleanup)

describe('IssueDetailHeader', () => {
  it('leaves git state to the rail', () => {
    const { container } = renderHeader()

    expect(container.querySelector('[data-testid="git-stamp"]')).toBeNull()
    expect(screen.queryByText(/issue\/628-bug-codex-terminal-reflow/)).toBeNull()
  })

  it('still reports what is waiting on the operator', () => {
    renderHeader([working('one')])

    expect(screen.getByText('1 working')).toBeTruthy()
  })

  it.each([
    ['Cancel', 0],
    ['Delete', 1],
  ])('asks in a dialog before deleting: %s', async (answer, calls) => {
    const deleteIssue = vi.fn()
    renderHeader([], { deleteIssue })
    await userEvent.click(screen.getByRole('button', { name: /more|actions/i }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^delete/i }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this task?' })
    expect(deleteIssue).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: answer }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteIssue).toHaveBeenCalledTimes(calls)
  })

  const choose = async (name: RegExp): Promise<void> => {
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name }))
  }

  it.each([
    ['Cancel', 0],
    ['Archive', 1],
  ])('asks in a dialog before archiving open work: %s', async (answer, calls) => {
    const toggleArchived = vi.fn()
    renderHeader([], { toggleArchived })
    await choose(/^archive/i)
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive this open task?' })
    expect(toggleArchived).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: answer }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(toggleArchived).toHaveBeenCalledTimes(calls)
  })

  it('archives a closed task without asking', async () => {
    const toggleArchived = vi.fn()
    renderHeader([], { toggleArchived }, { stage: 'done', childCount: 0 })
    await choose(/^archive/i)
    expect(toggleArchived).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('flags the task with the question written in the dialog', async () => {
    const flagForHuman = vi.fn()
    renderHeader([], { flagForHuman })
    await choose(/^flag for human/i)
    const dialog = await screen.findByRole('dialog', { name: 'Flag this task for a person' })
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Question (optional)' }),
      '  Ship it or hold?  ',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Flag task' }))
    expect(flagForHuman.mock.calls).toEqual([['Ship it or hold?']])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it.each([
    ['Flag task', [[undefined]]],
    ['Cancel', []],
  ])('without a question, %s does what it says', async (answer, calls) => {
    const flagForHuman = vi.fn()
    renderHeader([], { flagForHuman })
    await choose(/^flag for human/i)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: answer }))
    expect(flagForHuman.mock.calls).toEqual(calls)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
