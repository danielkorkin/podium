import type { SessionView } from '@podium/client-core/session-values'
// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssue } from '@/lib/test-issue'
import { IssueNow } from './IssueNow'

const session = (id: string, phase = 'working'): SessionView =>
  ({
    sessionId: id,
    issueId: 'issue',
    agentKind: 'codex',
    name: `Agent ${id}`,
    status: phase === 'working' ? 'live' : 'exited',
    archived: false,
    activityAt: '2026-08-08T12:00:00.000Z',
    machineOnline: true,
    agentStateLive: phase === 'working',
    agentState:
      phase === 'working' ? { state: 'working', since: '2026-08-08T12:00:00.000Z' } : null,
  }) as unknown as SessionView

afterEach(cleanup)

describe('IssueNow', () => {
  it('keeps the live summary compact and leaves branch state to the rail', () => {
    const open = vi.fn()
    const issue = makeIssue({
      id: 'issue',
      branch: 'issue/641-task-detail-visual-polish',
      gitState: {
        branch: 'issue/641-task-detail-visual-polish',
        updatedAt: '2026-08-08T12:00:00.000Z',
        shared: false,
        dirtyFiles: 2,
      },
    })

    render(
      <IssueNow
        issue={issue}
        sessions={['one', 'two', 'three', 'four'].map((id) => session(id))}
        onOpenSession={open}
      />,
    )

    expect(screen.getByText('Agent one')).toBeTruthy()
    expect(screen.getByText('Agent two')).toBeTruthy()
    expect(screen.queryByText('Agent four')).toBeNull()
    expect(screen.getByText('1 more working')).toBeTruthy()
    expect(screen.queryByText('issue/641-task-detail-visual-polish')).toBeNull()

    fireEvent.click(screen.getByText('Agent one'))
    expect(open).toHaveBeenCalledWith('one')
  })

  it('drops the frame when nothing is live, and keeps the fact to one line', () => {
    const issue = makeIssue({ id: 'issue' })
    const { container } = render(
      <IssueNow
        issue={issue}
        sessions={[session('one', 'done'), session('two', 'done')]}
        onOpenSession={vi.fn()}
      />,
    )

    // One quiet line, not a panel: no rows, nothing to open.
    expect(screen.getByTestId('issue-now').textContent).toBe('2 sessions, none working')
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('gives a waiting agent no row, and nothing at all when something louder is on screen', () => {
    const { container } = render(
      <IssueNow
        issue={makeIssue({ id: 'issue' })}
        sessions={[session('one', 'needs_user')]}
        onOpenSession={vi.fn()}
        hideIdle
      />,
    )
    expect(container.innerHTML).toBe('')
  })

  it('does not create a duplicate branch-only block', () => {
    const issue = makeIssue({
      branch: 'issue/641-task-detail-visual-polish',
      worktreePath: '/repo/.worktrees/issue-641',
    })
    const { container } = render(<IssueNow issue={issue} sessions={[]} onOpenSession={vi.fn()} />)

    expect(container.innerHTML).toBe('')
  })
})
