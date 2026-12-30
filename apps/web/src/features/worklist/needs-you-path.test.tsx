// @vitest-environment happy-dom
import '@podium/client-graph/synced-models'
import { reportAgents } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { runInAction } from 'mobx'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openNeed } from '@/app/open-need'
import { TaskWithoutAgent } from '@/app/TaskWithoutAgent'
import { useCloseTask } from '@/features/issues/use-close-task'
import { NeedsYouGroup } from './NeedsYouGroup'
import { NeedsYouHome } from './NeedsYouHome'
import { NextNeedLine } from './NextNeedLine'
import { WorklistMotion } from './worklist-motion'

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()

const mocks = vi.hoisted(() => ({
  pool: null as unknown,
  ui: { paneA: null, selectedIssueId: null as string | null, setSelectedIssueId: vi.fn() },
  close: vi.fn(async () => {}),
  setTucked: vi.fn(async () => {}),
  update: vi.fn(async () => {}),
  start: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}))
vi.mock('@/app/store-worklist-pool', () => ({ useWorklistPool: () => mocks.pool }))
vi.mock('@/app/open-need', () => ({ openNeed: vi.fn(), nextNeedShortcut: () => 'mod+j' }))
vi.mock('@/app/NewPanelMenu', () => ({
  NewPanelMenu: ({ trigger }: { trigger: React.ReactNode }) => trigger,
}))
vi.mock('@/features/issues/CardAge', () => ({ CardAge: () => 'age' }))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@podium/client-core/react', async (original) => ({
  ...(await original<object>()),
  useUi: () => mocks.ui,
  useUiValue: (key: 'paneA' | 'selectedIssueId') => mocks.ui[key],
  useCommands: () => ({
    issues: { close: mocks.close, setTucked: mocks.setTucked, update: mocks.update },
    sessions: { startIssueSession: mocks.start },
  }),
}))

let pool: MobxPool
const issue = (n: number, over: object = {}) => ({
  kind: 'issue',
  id: `task-${n}`,
  value: {
    id: `task-${n}`,
    seq: n,
    title: `Task ${n}`,
    stage: 'in_progress',
    audience: 'human',
    repoPath: '/synthetic',
    deps: [],
    createdAt: at(600),
    updatedAt: at(500),
    ...over,
  },
})
/** An agent that asks, the lower the number the longer ago; or one that works. */
const agent = (n: number, asks = true) => ({
  kind: 'session',
  id: `agent-${n}`,
  value: {
    sessionId: `agent-${n}`,
    issueId: `task-${n}`,
    cwd: '/synthetic',
    agentKind: 'claude-code',
    status: 'live',
    archived: false,
    activityAt: at(1),
    createdAt: at(600),
    agentState: asks
      ? {
          state: 'blocked',
          since: at(100 - n),
          need: { kind: 'question' },
        }
      : { state: 'working', since: at(1) },
  },
})
const load = (...rows: object[]) =>
  act(() => {
    pool.apply({ type: 'replace', rows: rows as never })
    runInAction(() => {
      for (const row of rows as ReturnType<typeof agent>[]) {
        if (row.kind !== 'session') continue
        const n = Number(row.id.split('-')[1])
        if (row.value.agentState.state === 'blocked')
          pool.tables.pendingInteraction.set(`ask-${n}`, request(n) as never)
        else pool.tables.pendingInteraction.delete(`ask-${n}`)
      }
    })
  })
/** The open request says what the agent asks; its state only that it does. */
const request = (n: number) => ({
  id: `ask-${n}`,
  sessionId: `agent-${n}`,
  kind: 'question',
  payload: {
    v: 1,
    questions: [{ question: `Question ${n}?`, multiSelect: false, options: [] }],
  },
  answerable: 'structured',
  status: 'asked',
  askedAt: at(100 - n),
})
const asking = (...ns: number[]) => ns.flatMap((n) => [issue(n), agent(n)])
const names = () =>
  screen
    .queryAllByTestId('needs-row')
    .map((row) => `${row.dataset.need?.match(/\d+/)?.[0]}${row.dataset.gone ? ' gone' : ''}`)

beforeEach(() => {
  pool = new MobxPool({ selectedIssueId: null, coarseNow: Date.now() })
  reportAgents(pool)
  // Agent n's open request is ask n.
  pool.sources.register(['noticeSession'], {
    read: (_entity: string, id: string) => ({ interactions: [id.replace('agent', 'ask')] }),
    dispose() {},
  } as never)
  mocks.pool = pool
})
afterEach(() => {
  cleanup()
  pool.dispose()
  vi.clearAllMocks()
  mocks.ui.selectedIssueId = null
})

describe('the needs-you group', () => {
  const group = (held = false) => (
    <WorklistMotion layoutGroupId="test">
      <NeedsYouGroup pool={pool} held={held} />
    </WorklistMotion>
  )

  it('shows the five who waited longest, then the rest in place', () => {
    load(...asking(1, 2, 3, 4, 5, 6, 7))
    render(group())
    expect(screen.getByTestId('needs-group-count').textContent).toBe('7')
    expect(names()).toEqual(['1', '2', '3', '4', '5'])
    expect(screen.getAllByTestId('needs-row')[0]?.textContent).toContain('answer Question 1?')
    fireEvent.click(screen.getByText('2 more'))
    expect(names()).toHaveLength(7)
    fireEvent.click(screen.getByText('Show fewer'))
    fireEvent.click(screen.getAllByTestId('needs-row')[1]!)
    expect(openNeed).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: 'task-2', sessionId: 'agent-2' }),
      mocks.ui,
    )
  })

  it('moves no row under the pointer', () => {
    load(...asking(2, 3, 4))
    const { rerender } = render(group(true))
    load(issue(2), agent(2, false), ...asking(1, 3, 4))
    // 2 is answered and 1 has waited longer than anyone: every place stays.
    expect(names()).toEqual(['2 gone', '3', '4'])
    expect(screen.getByTestId('needs-group-count').textContent).toBe('3')
    expect(screen.getByTestId('needs-group-new').textContent).toBe('1 new')
    rerender(group(false))
    expect(names().filter((name) => !name.endsWith('gone'))).toEqual(['1', '3', '4'])
  })

  it('says so when nobody waits', () => {
    render(group())
    expect(screen.getByTestId('needs-group').textContent).toBe('Nothing needs you.')
  })
})

describe('the home of Work', () => {
  it('leads to the one who waited longest, and is not there otherwise', () => {
    render(<NeedsYouHome />)
    expect(screen.queryByTestId('needs-home')).toBeNull()
    load(...asking(2, 1))
    expect(screen.getByTestId('needs-home').textContent).toContain('Question 1?')
    fireEvent.click(screen.getByRole('button', { name: 'Go to it' }))
    expect(openNeed).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'agent-1' }),
      mocks.ui,
    )
  })
})

describe('the next one', () => {
  it('appears after this agent is answered, and goes when it asks again', () => {
    load(...asking(1, 2))
    render(<NextNeedLine sessionId="agent-1" active />)
    expect(screen.queryByTestId('next-need')).toBeNull()
    load(issue(1), agent(1, false), ...asking(2))
    expect(screen.getByTestId('next-need').textContent).toContain('Task 2')
    fireEvent.click(screen.getByRole('button', { name: 'Go to it' }))
    expect(openNeed).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'agent-2' }),
      mocks.ui,
    )
    load(...asking(1, 2))
    expect(screen.queryByTestId('next-need')).toBeNull()
  })

  it('stays away from an agent that never asked, and when nobody else waits', () => {
    load(issue(1), agent(1, false), ...asking(2))
    const { unmount } = render(<NextNeedLine sessionId="agent-1" active />)
    expect(screen.queryByTestId('next-need')).toBeNull()
    unmount()
    load(...asking(1))
    render(<NextNeedLine sessionId="agent-1" active />)
    load(issue(1), agent(1, false))
    expect(screen.queryByTestId('next-need')).toBeNull()
  })
})

describe('closing a task yourself', () => {
  const Close = () => {
    const close = useCloseTask()
    return (
      <button type="button" onClick={() => void close(['task-1', 'task-2'], 'done')}>
        Close
      </button>
    )
  }

  it('puts it away at once, and Undo puts everything back', async () => {
    load(issue(1), issue(2, { stage: 'review', parentId: 'task-1' }))
    mocks.ui.selectedIssueId = 'task-1'
    render(<Close />)
    await act(async () => {
      fireEvent.click(screen.getByText('Close'))
    })
    expect(mocks.close.mock.calls).toEqual([
      ['task-1', 'done'],
      ['task-2', 'done'],
    ])
    // A sub-task has no row of its own to put away.
    expect(mocks.setTucked.mock.calls).toEqual([['task-1', true]])
    const [words, options] = mocks.toast.mock.calls[0] as unknown as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect(words).toBe('Closed 2 tasks')
    expect(options).not.toHaveProperty('description')
    // Putting a task away takes it off the screen.
    mocks.ui.selectedIssueId = null
    await act(async () => options.action.onClick())
    expect(mocks.update.mock.calls).toEqual([
      ['task-1', { stage: 'in_progress' }],
      ['task-2', { stage: 'review' }],
    ])
    expect(mocks.setTucked).toHaveBeenLastCalledWith('task-1', false)
    expect(mocks.ui.setSelectedIssueId).toHaveBeenCalledWith('task-1')
  })
})

describe('closing a task whose agent runs', () => {
  it('says that Undo does not bring the agent back', async () => {
    const Close = () => {
      const close = useCloseTask()
      return (
        <button type="button" onClick={() => void close('task-1', 'done')}>
          Close
        </button>
      )
    }
    load(issue(1), agent(1, false))
    render(<Close />)
    await act(async () => {
      fireEvent.click(screen.getByText('Close'))
    })
    expect(mocks.toast).toHaveBeenCalledWith(
      'Closed “Task 1”',
      expect.objectContaining({ description: expect.stringContaining('were stopped') }),
    )
  })
})

describe('a task with no agent', () => {
  const pane = (onOpened = vi.fn()) => (
    <TaskWithoutAgent
      issueId={'task-1' as never}
      worktree={{} as never}
      onOpened={onOpened}
      fallback={<p>something else</p>}
    />
  )

  it('says what it is and starts one', async () => {
    load(issue(1, { stage: 'planning' }))
    mocks.start.mockReturnValue({ sessionId: 'new', settled: Promise.resolve(true) })
    const onOpened = vi.fn()
    render(pane(onOpened))
    // Not said until this device knows who sits on the task.
    expect(screen.getByText('something else')).toBeTruthy()
    vi.spyOn(pool.collections, 'treeHeld').mockReturnValue(true)
    load(issue(1, { stage: 'backlog' }))
    expect(screen.getByTestId('task-without-agent').textContent).toContain('Task 1')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start an agent' }))
    })
    expect(mocks.start).toHaveBeenCalledWith({ issueId: 'task-1', mode: 'begin' })
    expect(onOpened).toHaveBeenCalledWith('new')
  })

  it('leaves a staffed or finished task to the pane it had', () => {
    load(issue(1), agent(1, false))
    render(pane())
    expect(screen.getByText('something else')).toBeTruthy()
    load(issue(1, { stage: 'done' }))
    expect(screen.getByText('something else')).toBeTruthy()
  })
})
