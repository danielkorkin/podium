import { reportAgents } from '@podium/client-graph/live-fixture'
import '@/test-support/mock-store-action-ports'
// @vitest-environment happy-dom

import { MobxPool } from '@podium/client-graph'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeIssue } from '@/lib/test-issue'

const f = vi.hoisted(() => ({
  pool: null as MobxPool | null,
  projections: vi.fn(),
  globalSessions: vi.fn(),
  close: vi.fn(async () => {}),
  update: vi.fn(async () => {}),
}))
vi.mock('@/app/store', () => ({
  readFixture: (select: (state: unknown) => unknown) =>
    select({
      closeIssue: f.close,
      updateIssue: f.update,
      get sessions() {
        f.globalSessions()
        throw new Error('Global session roster requested')
      },
    }),
}))
vi.mock('@/app/store-worklist-pool', () => ({
  useWorklistPool: () => f.pool,
  useWorklistPoolProjection: <T,>(read: (pool: MobxPool) => T, empty: T): T => {
    f.projections()
    return f.pool ? read(f.pool) : empty
  },
}))

import { IssueBulkCloseDialog, IssueCloseDialog, useIssueCloseGuard } from './issue-lifecycle'
import { useIssueStatusApply } from './use-issue-status-apply'

const old = '2020-01-01T00:00:00Z'
const issue = makeIssue({ id: 'guard-issue', memberSessionIds: [] })
function setup() {
  f.pool = new MobxPool({ selectedIssueId: null, coarseNow: Date.parse('2026-10-05') }, undefined, {
    load: () => undefined,
    worklist: 'demand',
    schedule: () => () => {},
  })
  reportAgents(f.pool).online('host', true)
  f.pool.apply({
    type: 'replace',
    rows: [
      { kind: 'issue', id: issue.id, value: { ...issue, needsHuman: false } as never },
      {
        kind: 'session',
        id: 'guard-session',
        value: {
          sessionId: 'guard-session',
          machineId: 'host',
          issueId: issue.id,
          agentKind: 'codex',
          cwd: '/fixture',
          status: 'live',
          activityAt: old,
          createdAt: old,
          agentState: { state: 'working', since: old },
        } as never,
      },
    ],
  })
  return f.pool
}
afterEach(() => {
  cleanup()
  f.pool?.dispose()
  f.pool = null
  vi.clearAllMocks()
})

it('has no concern demand while single/bulk dialogs and status controls are closed', () => {
  const pool = setup(),
    row = vi.spyOn(pool, 'row')
  render(
    <IssueCloseDialog issue={issue} reason={null} onOpenChange={() => {}} onConfirm={() => {}} />,
  )
  render(
    <IssueBulkCloseDialog
      issues={[issue, makeIssue({ id: 'another' })]}
      reason={null}
      onOpenChange={() => {}}
      onConfirm={() => {}}
    />,
  )
  const hook = renderHook(() => useIssueStatusApply())
  expect(hook.result.current.dialog).toBeNull()
  expect(f.projections).not.toHaveBeenCalled()
  expect(row).not.toHaveBeenCalled()
  expect(f.globalSessions).not.toHaveBeenCalled()
})

it('uses current addressed concern counts even when the captured catalog has empty member IDs', () => {
  const pool = setup()
  const hook = renderHook(() => useIssueCloseGuard())
  expect(hook.result.current(issue)).toBe(true)
  const dialog = render(
    <IssueCloseDialog issue={issue} reason="done" onOpenChange={() => {}} onConfirm={() => {}} />,
  )
  expect(screen.getByText(/An agent is still working on this/)).toBeTruthy()
  pool.apply({
    type: 'update',
    rows: [
      {
        kind: 'session',
        id: 'guard-session',
        value: {
          sessionId: 'guard-session',
          machineId: 'host',
          issueId: issue.id,
          agentKind: 'codex',
          cwd: '/fixture',
          status: 'exited',
          activityAt: old,
          createdAt: old,
        } as never,
      },
    ],
  })
  dialog.rerender(
    <IssueCloseDialog issue={issue} reason="done" onOpenChange={() => {}} onConfirm={() => {}} />,
  )
  expect(hook.result.current(issue)).toBe(false)
  expect(screen.queryByText(/still working/)).toBeNull()
  expect(f.globalSessions).not.toHaveBeenCalled()
})

it('shows pending facts and disables close when attachment or the named issue is unavailable', () => {
  const confirm = vi.fn()
  const hook = renderHook(() => useIssueCloseGuard())
  expect(hook.result.current(issue)).toBe(true)
  const dialog = render(
    <IssueCloseDialog issue={issue} reason="done" onOpenChange={() => {}} onConfirm={confirm} />,
  )
  expect(screen.getByText('Checking this task…')).toBeTruthy()
  const button = screen.getByRole('button', { name: 'Close task' }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  act(() => button.click())
  expect(confirm).not.toHaveBeenCalled()
  setup().apply({ type: 'replace', rows: [] })
  dialog.rerender(
    <IssueCloseDialog issue={issue} reason="done" onOpenChange={() => {}} onConfirm={confirm} />,
  )
  expect(screen.getByText('Checking this task…')).toBeTruthy()
})

it('does not call a legacy roster callback when applying one status', () => {
  setup()
  const roster = vi.fn(() => {
    throw new Error('History roster rebuilt')
  })
  const hook = renderHook(() => useIssueStatusApply([], roster))
  act(() => hook.result.current.pick(issue, 'close:done'))
  expect(hook.result.current.dialog).not.toBeNull()
  expect(roster).not.toHaveBeenCalled()
  expect(f.close).not.toHaveBeenCalled()
  expect(f.globalSessions).not.toHaveBeenCalled()
})

const working = (id: string, issueId: string, state = 'working') => ({
  kind: 'session' as const,
  id,
  value: {
    sessionId: id,
    machineId: 'host',
    issueId,
    agentKind: 'codex',
    cwd: '/fixture',
    status: 'live',
    activityAt: old,
    createdAt: old,
    agentState: { state, since: old },
  } as never,
})

it('asks one plain question when a working agent is all a close would cut off', () => {
  setup()
  const confirm = vi.fn()
  render(
    <IssueCloseDialog issue={issue} reason="done" onOpenChange={() => {}} onConfirm={confirm} />,
  )
  expect(screen.getByRole('alertdialog').textContent).toContain(
    'An agent is still working on this. Closing stops it, and Undo does not start it again.',
  )
  expect(screen.queryByTestId('issue-close-concerns')).toBeNull()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
  act(() => screen.getByRole('button', { name: 'Close and stop' }).click())
  expect(confirm).toHaveBeenCalledWith('done')
})

it('asks nothing about an idle agent', () => {
  const pool = setup()
  pool.apply({ type: 'update', rows: [working('guard-session', issue.id, 'idle')] })
  expect(renderHook(() => useIssueCloseGuard()).result.current(issue)).toBe(false)
})

it('asks once for several tasks, with the number of working agents', () => {
  const pool = setup()
  const other = makeIssue({ id: 'other-issue', memberSessionIds: [] })
  pool.apply({
    type: 'update',
    rows: [
      { kind: 'issue', id: other.id, value: { ...other, needsHuman: false } as never },
      working('second', other.id),
      working('third', other.id),
      working('resting', other.id, 'idle'),
    ],
  })
  render(
    <IssueBulkCloseDialog
      issues={[issue, other]}
      reason="done"
      onOpenChange={() => {}}
      onConfirm={() => {}}
    />,
  )
  const words = screen.getByRole('alertdialog').textContent
  expect(words).toContain('Close 2 tasks?')
  expect(words).toContain(
    '3 agents are still working on these tasks. Closing stops them, and Undo does not start them again.',
  )
  expect(screen.getByRole('button', { name: 'Close and stop' })).toBeTruthy()
})

it('lists the tasks when a batch holds more than working agents', () => {
  const pool = setup()
  const asks = makeIssue({ id: 'asks', displayRef: 'POD-7', title: 'Asks', memberSessionIds: [] })
  const tidy = makeIssue({ id: 'tidy', displayRef: 'POD-8', title: 'Tidy', memberSessionIds: [] })
  pool.apply({
    type: 'update',
    rows: [
      { kind: 'issue', id: asks.id, value: { ...asks, needsHuman: true } as never },
      { kind: 'issue', id: tidy.id, value: { ...tidy, needsHuman: false } as never },
    ],
  })
  render(
    <IssueBulkCloseDialog
      issues={[issue, asks, tidy]}
      reason="done"
      onOpenChange={() => {}}
      onConfirm={() => {}}
    />,
  )
  const list = screen.getByTestId('issue-bulk-close-concerns').textContent
  expect(list).toContain('Asks')
  // The clean one is counted, not listed.
  expect(list).not.toContain('Tidy')
  expect(screen.getByText(/The other task has nothing unresolved/)).toBeTruthy()
  expect(screen.getByText(/An agent is still working on these tasks/)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Close 3 anyway' })).toBeTruthy()
})

it('keeps the list when more than a working agent is unresolved, and still says it stops', () => {
  const pool = setup()
  pool.apply({
    type: 'update',
    rows: [{ kind: 'issue', id: issue.id, value: { ...issue, needsHuman: true } as never }],
  })
  render(
    <IssueCloseDialog issue={issue} reason="done" onOpenChange={() => {}} onConfirm={() => {}} />,
  )
  const list = screen.getByTestId('issue-close-concerns').textContent
  expect(list).toContain('Human input is still needed')
  expect(list).toContain('Closing stops it, and Undo does not start it again.')
  expect(screen.getByRole('button', { name: 'Close anyway' })).toBeTruthy()
})
