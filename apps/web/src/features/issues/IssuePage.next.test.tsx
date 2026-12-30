import { ConfirmProvider } from '@/lib/hooks/use-confirm'
import '@/test-support/mock-core-store-handle'
import '@/test-support/mock-pool-fixture'
// @vitest-environment happy-dom

/** The block under the title: what the task needs from you, who works on it, or how to start it. */
import type { SessionMeta } from '@podium/model'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssue } from '@/lib/test-issue'
import { poolFixtureStore } from '@/test-support/pool-issue-fixture'
import { allIssueViewModels } from '../../../../../tests/worklist/diagnostics/reference/issue-view-models'
import '@/test-support/model-catalog-mock'
import { IssuePage } from './IssuePage'

const { navigateToSession, closeIssue } = vi.hoisted(() => ({
  navigateToSession: vi.fn(),
  closeIssue: vi.fn(async () => {}),
}))
const world = vi.hoisted(() => ({
  current: null as ReturnType<typeof poolFixtureStore> | null,
}))

vi.mock('@/app/store', () => {
  // POD-3911: history openings retain a stable API, as the real runtime does.
  let api: unknown
  const state = () =>
    ({
      trpc: (api ??= {
        settings: { get: { query: vi.fn(async () => ({})) } },
        issues: {
          events: { query: vi.fn(async () => []) },
          comments: { query: vi.fn(async () => []) },
          mail: { query: vi.fn(async () => []) },
          update: { mutate: vi.fn() },
          clearNeedsHuman: { mutate: vi.fn() },
        },
      }),
      hub: { onIssues: () => () => {} },
      repos: [],
      machines: [],
      sessions: [],
      issues: [],
      ...world.current,
      httpOrigin: 'http://localhost',
      openArtifact: vi.fn(),
      openFileInWorktree: vi.fn(),
      navigateToSession,
      closeIssue,
    }) as never
  return {
    useStore: () => state(),
    readFixture: (sel: (s: unknown) => unknown) => sel(state()),
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const STAMP = '2026-11-01T12:00:00.000Z'
const agent = (id: string, issueId: string, over: object = {}): SessionMeta =>
  ({
    sessionId: id,
    issueId,
    cwd: '/r',
    machineId: 'm',
    agentKind: 'claude-code',
    title: id,
    name: id,
    status: 'live',
    archived: false,
    createdAt: STAMP,
    activityAt: STAMP,
    readAt: null,
    unread: false,
    ...over,
  }) as unknown as SessionMeta
const asks = (kind: string) => ({
  agentState: { state: 'blocked', since: STAMP, need: { kind } },
})
const working = { agentState: { state: 'working', since: STAMP } }

const onNavigate = vi.fn()
const show = (
  issues: Parameters<typeof makeIssue>[0][],
  sessions: SessionMeta[] = [],
  pendingInteractions: object[] = [],
): void => {
  world.current = poolFixtureStore({
    issues: issues.map((over) => makeIssue({ repoPath: '/r', worktreePath: null, ...over })),
    sessions,
    machines: [{ id: 'm', name: 'm', hostname: 'm', online: true }],
    pendingInteractions,
  } as unknown as Parameters<typeof poolFixtureStore>[0])
  const all = allIssueViewModels(world.current.replica)
  const issue = all.find((row) => row.id === 'i-1')!
  render(
    <IssuePage issue={issue} orderedIds={[issue.id]} onBack={vi.fn()} onNavigate={onNavigate} />,
    { wrapper: ConfirmProvider },
  )
}
const block = () => within(screen.getByTestId('issue-next'))

describe('the block under the title', () => {
  it('names the agent that waits, says why, and opens it', () => {
    show([{ id: 'i-1', stage: 'in_progress' }], [agent('Reviewer', 'i-1', asks('permission'))])
    const row = within(block().getByTestId('issue-ask'))
    expect(row.getByText('Needs you · approve')).toBeTruthy()
    expect(row.getByText('Reviewer')).toBeTruthy()
    fireEvent.click(row.getByRole('button', { name: 'Open agent' }))
    expect(navigateToSession).toHaveBeenCalledWith('Reviewer')
    // The waiting agent is said once, not again as an idle session.
    expect(screen.queryByTestId('issue-now')).toBeNull()
  })

  it('shows the command to allow, and whose it is under it', () => {
    // The state says that it waits; what for is on its open request.
    show(
      [{ id: 'i-1', stage: 'in_progress' }],
      [agent('Reviewer', 'i-1', asks('permission'))],
      [
        {
          id: 'ask',
          sessionId: 'Reviewer',
          kind: 'permission',
          payload: { v: 1, toolName: 'Bash', inputSummary: 'pod install', canAlwaysAllow: false },
          answerable: 'structured',
          status: 'asked',
          askedAt: STAMP,
        },
      ],
    )
    const [, text, detail] = block().getByTestId('issue-ask').querySelectorAll('p')
    expect(text?.textContent).toBe('Bash: pod install')
    expect(detail?.textContent).toBe('Reviewer')
  })

  it('puts the offer first, and who made it under it', () => {
    show(
      [{ id: 'i-1', stage: 'in_progress' }],
      [
        agent('Builder', 'i-1', {
          agentState: {
            state: 'idle',
            since: STAMP,
            outcome: 'done',
          },
          offer: {
            message: 'Login screen ready to merge\nTests pass.',
            createdAt: STAMP,
            actions: [],
          },
        }),
      ],
    )
    const row = within(block().getByTestId('issue-ask'))
    expect(row.getByText('Login screen ready to merge')).toBeTruthy()
    expect(row.getByText('Builder')).toBeTruthy()
  })

  it('offers Mark done on a task in review that no agent holds', async () => {
    show([{ id: 'i-1', stage: 'review' }])
    expect(block().getByText('Needs you · review')).toBeTruthy()
    fireEvent.click(block().getByRole('button', { name: 'Mark done' }))
    await waitFor(() => expect(closeIssue).toHaveBeenCalledWith('i-1', 'done'))
  })

  it('shows who is working when nothing waits', () => {
    show([{ id: 'i-1', stage: 'in_progress' }], [agent('Builder', 'i-1', working)])
    expect(block().queryByTestId('issue-ask')).toBeNull()
    fireEvent.click(block().getByRole('button', { name: /Builder/ }))
    expect(navigateToSession).toHaveBeenCalledWith('Builder')
  })

  it('holds the start controls until the work has begun, and then says nobody is on it', () => {
    show([{ id: 'i-1', stage: 'backlog' }])
    expect(block().getByRole('button', { name: 'Start work' })).toBeTruthy()
    cleanup()
    show([{ id: 'i-1', stage: 'planning' }])
    expect(block().queryByRole('button', { name: 'Start work' })).toBeNull()
    expect(block().getByText('No agent is on this task.')).toBeTruthy()
    expect(block().getByRole('button', { name: 'Open in Work' })).toBeTruthy()
  })

  it('keeps a question on a parked task, without saying it needs you', () => {
    const flagged = { id: 'i-1', needsHuman: true, asked: { question: 'Which key?', at: STAMP } }
    show([{ ...flagged, stage: 'planning' }])
    expect(block().getByText('Which key?')).toBeTruthy()
    expect(block().getByText('Needs you · answer')).toBeTruthy()
    cleanup()
    show([{ ...flagged, stage: 'backlog' }])
    expect(block().getByText('Which key?')).toBeTruthy()
    expect(block().getByText('Not needed yet')).toBeTruthy()
    expect(block().queryByText('Needs you · answer')).toBeNull()
    expect(block().getByRole('button', { name: 'Resolve' })).toBeTruthy()
  })

  it('says an agent is snoozed instead of what it asks', () => {
    show(
      [{ id: 'i-1', stage: 'in_progress' }],
      [agent('Builder', 'i-1', { ...asks('question'), snoozedUntil: null })],
    )
    expect(screen.queryByTestId('issue-ask')).toBeNull()
    expect(screen.getAllByText('Snoozed').length).toBeGreaterThan(0)
  })

  it('says nothing on a finished task', () => {
    show([{ id: 'i-1', stage: 'done' }])
    expect(screen.getByTestId('issue-next').textContent).toBe('')
  })
})
