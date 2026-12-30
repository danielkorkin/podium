// @vitest-environment happy-dom
/**
 * THE NOTICE TRAY (POD-6881, acceptance 6): the bell shows my unread count;
 * opening a notice marks it read and goes to its subject; "Mark all read"
 * clears the count. Over a real pool; the commands and navigation are spies,
 * and the server's answer is the feed update a real server would push.
 */

import { reportAgents } from '@podium/client-graph/live-fixture'
import { MobxPool } from '@podium/client-graph/pool'
import { asUserId, type NoticeWire, noticeRowId, overseerRowId } from '@podium/model'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  pool: null as unknown,
  actions: {
    trpc: { marker: 'trpc' },
    setOpenIssueId: vi.fn(),
    navigateToSession: vi.fn(),
    setView: vi.fn(),
    openMachineSettings: vi.fn(),
    openOverseer: vi.fn(),
  },
  markRead: vi.fn(async () => {}),
  markAll: vi.fn(async () => {}),
  reveal: vi.fn(),
}))

vi.mock('@/app/store-worklist-pool', () => ({ useWorklistPool: () => h.pool }))
vi.mock('@/app/shell-data', () => ({ useShellActions: () => h.actions }))
vi.mock('@/features/issues/CardAge', () => ({ CardAge: () => '2m' }))
vi.mock('./reveal-comment', () => ({ revealComment: h.reveal }))
vi.mock('@podium/client-graph/notice-inbox', async (actual) => ({
  ...(await actual<typeof import('@podium/client-graph/notice-inbox')>()),
  markNoticeRead: h.markRead,
  markAllNoticesRead: h.markAll,
}))

import { NoticeTray } from './NoticeTray'

const ME = asUserId('mem_me')

function row(noticeId: string, patch: Partial<NoticeWire> = {}) {
  const value: NoticeWire = {
    noticeId,
    recipientUserId: ME,
    kind: 'mention',
    subjectKind: 'issue',
    subjectId: 'iss_task',
    subjectAnchor: `cmt_${noticeId}`,
    title: `Bob mentioned you on POD-1: Task ${noticeId}`,
    body: '@Me look',
    createdAt: `2026-11-13T00:00:0${noticeId === 'a' ? 1 : 2}.000Z`,
    ...patch,
  }
  const id = noticeRowId(ME, noticeId)
  return { kind: 'inboxNotice' as const, id, value: { ...value, id } as never }
}

let pool: MobxPool

beforeEach(() => {
  pool = new MobxPool({ selectedIssueId: null, coarseNow: Date.parse('2026-11-13') }, undefined, {
    load: () => undefined,
    schedule: () => () => {},
  })
  reportAgents(pool)
  h.pool = pool
  for (const spy of [h.markRead, h.markAll, h.reveal, ...Object.values(h.actions)]) {
    if (typeof spy === 'function' && 'mockClear' in spy) spy.mockClear()
  }
})

afterEach(() => {
  cleanup()
  pool.dispose()
})

const count = () => screen.queryByTestId('notice-count')?.textContent ?? null

describe('NoticeTray', () => {
  it('shows the unread count and nothing when all are read', () => {
    pool.apply({
      type: 'replace',
      rows: [row('a'), row('b'), row('c', { readAt: '2026-11-13T00:01:00.000Z' })],
    })
    render(<NoticeTray />)
    expect(count()).toBe('2')
    expect(screen.getByTestId('notice-tray').getAttribute('aria-label')).toBe('Notices, 2 unread')

    act(() => {
      pool.apply({
        type: 'update',
        rows: [
          row('a', { readAt: '2026-11-13T00:01:00.000Z' }),
          row('b', { readAt: '2026-11-13T00:01:00.000Z' }),
        ],
      })
    })
    expect(count()).toBeNull()
  })

  it('lists my notices newest first, and says so when there are none', () => {
    pool.apply({ type: 'replace', rows: [row('a'), row('b')] })
    const { unmount } = render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    expect(screen.getAllByTestId('notice-row').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Task b'),
      expect.stringContaining('Task a'),
    ])
    unmount()

    pool.apply({ type: 'replace', rows: [] })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    expect(screen.getByTestId('notice-empty').textContent).toBe(
      'Nothing needs you, and no notices.',
    )
  })

  it('lists what needs me first, longest wait first, and never says nothing does meanwhile', () => {
    const stamp = (minute: number) => `2026-11-12T23:${String(minute).padStart(2, '0')}:00.000Z`
    const task = (id: string, patch: object = {}) => ({
      kind: 'issue' as const,
      id,
      value: {
        id,
        seq: 1,
        title: `Task ${id}`,
        stage: 'in_progress',
        audience: 'human',
        repoPath: '/synthetic',
        deps: [],
        createdAt: stamp(0),
        updatedAt: stamp(30),
        ...patch,
      } as never,
    })
    const agent = (phase: object) => ({
      kind: 'session' as const,
      id: 'agent',
      value: {
        sessionId: 'agent',
        issueId: 'one',
        title: 'Builder',
        cwd: '/synthetic',
        agentKind: 'claude-code',
        status: 'live',
        archived: false,
        createdAt: stamp(0),
        activityAt: stamp(40),
        agentState: phase,
      } as never,
    })
    const asking = { state: 'blocked', since: stamp(40), need: { kind: 'question' } }
    pool.apply({
      type: 'replace',
      rows: [task('one'), task('two', { type: 'decision' }), agent(asking)],
    })
    render(<NoticeTray />)
    // How many need me is beside the bell; the bell counts unread notices.
    expect(count()).toBeNull()
    fireEvent.click(screen.getByTestId('notice-tray'))
    expect(document.documentElement.dataset.noticesOpen).toBe('true')
    expect(screen.queryByTestId('notice-empty')).toBeNull()
    expect(
      screen
        .getAllByTestId('need-row')
        .map((r) => r.querySelector('svg')?.getAttribute('data-reason')),
    ).toEqual(['decide', 'answer'])
    expect(screen.getAllByTestId('need-row').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Needs you · decide'),
      expect.stringContaining('Needs you · answer'),
    ])

    // Its row goes to the agent; a task that waits by itself opens its page.
    fireEvent.click(screen.getAllByTestId('need-row')[1]!)
    expect(h.actions.navigateToSession).toHaveBeenCalledWith('agent')
    fireEvent.click(screen.getByTestId('notice-tray'))
    fireEvent.click(screen.getAllByTestId('need-row')[0]!)
    expect(h.actions.setOpenIssueId).toHaveBeenCalledWith('two')

    act(() => {
      pool.apply({
        type: 'replace',
        rows: [task('one'), agent({ phase: 'working', since: stamp(41) })],
      })
    })
    fireEvent.click(screen.getByTestId('notice-tray'))
    expect(screen.queryAllByTestId('need-row')).toHaveLength(0)
  })

  it('shows five, then the rest in place; a met need keeps its space while I point at the list', () => {
    const decision = (n: number) => ({
      kind: 'issue' as const,
      id: `d${n}`,
      value: {
        id: `d${n}`,
        seq: n,
        title: `Choice ${n}`,
        stage: 'in_progress',
        audience: 'human',
        type: 'decision',
        repoPath: '/synthetic',
        deps: [],
        createdAt: `2026-11-12T23:0${n}:00.000Z`,
        updatedAt: `2026-11-12T23:0${n}:00.000Z`,
      } as never,
    })
    const all = [1, 2, 3, 4, 5, 6, 7].map(decision)
    pool.apply({ type: 'replace', rows: all })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    expect(screen.getAllByTestId('need-row')).toHaveLength(5)
    expect(screen.getByTestId('needs-more').textContent).toBe('2 more')
    fireEvent.click(screen.getByTestId('needs-more'))
    expect(screen.getAllByTestId('need-row')).toHaveLength(7)

    const list = screen.getAllByTestId('need-row')[0]?.closest('ul') as HTMLElement
    fireEvent.pointerEnter(list)
    act(() => pool.apply({ type: 'replace', rows: all.slice(1) }))
    expect(screen.getAllByTestId('need-row')).toHaveLength(6)
    expect(list.children).toHaveLength(7)
    fireEvent.pointerLeave(list)
    expect(list.children).toHaveLength(6)
  })

  it('opening a notice marks it read and goes to its task at the comment', async () => {
    pool.apply({ type: 'replace', rows: [row('a')] })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    fireEvent.click(screen.getByTestId('notice-row'))

    expect(h.markRead).toHaveBeenCalledWith(h.actions.trpc, 'a')
    expect(h.actions.setOpenIssueId).toHaveBeenCalledWith('iss_task')
    expect(h.reveal).toHaveBeenCalledWith('cmt_a')
    await waitFor(() => expect(screen.queryByTestId('notice-panel')).toBeNull())
  })

  it('opening a read notice goes there without marking it again; a session notice opens the session', () => {
    pool.apply({
      type: 'replace',
      rows: [
        row('a', { readAt: '2026-11-13T00:01:00.000Z' }),
        row('b', { subjectKind: 'session', subjectId: 'sess_1', subjectAnchor: undefined }),
      ],
    })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    const [session, read] = screen.getAllByTestId('notice-row')
    fireEvent.click(session as HTMLElement)
    expect(h.actions.navigateToSession).toHaveBeenCalledWith('sess_1')

    fireEvent.click(screen.getByTestId('notice-tray'))
    fireEvent.click(screen.getAllByTestId('notice-row')[1] as HTMLElement)
    expect(h.markRead).toHaveBeenCalledTimes(1)
    expect(h.markRead).toHaveBeenCalledWith(h.actions.trpc, 'b')
    expect(read).toBeTruthy()
  })

  it('opens a machine install notice at that machine’s settings', () => {
    pool.apply({
      type: 'replace',
      rows: [
        row('machine', {
          subjectKind: 'machine',
          subjectId: 'machine-1',
          subjectAnchor: undefined,
        }),
      ],
    })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    fireEvent.click(screen.getByTestId('notice-row'))
    expect(h.actions.openMachineSettings).toHaveBeenCalledWith('machine-1')
  })

  it('opens a notice about blocked work on the Overseer’s page, at that item', () => {
    pool.apply({
      type: 'replace',
      rows: [
        row('blocked', {
          kind: 'overseer-blocked',
          subjectKind: 'session',
          subjectId: 'overseer',
          subjectAnchor: 'e1',
        }),
      ],
    })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    fireEvent.click(screen.getByTestId('notice-row'))
    expect(h.actions.openOverseer).toHaveBeenCalledWith('e1')
    expect(h.actions.navigateToSession).not.toHaveBeenCalled()
  })

  it('while away lists what the overseer says is blocked once, and opens its page there', () => {
    const at = '2026-11-13T00:00:00.000Z'
    const entity = (kind: string, id: string, value: object) => ({ kind, id, value }) as never
    pool.apply({
      type: 'replace',
      rows: [
        entity('userPreferences', ME, { userId: ME, away: { enabled: true } }),
        entity('overseerRun', overseerRowId(ME, 'r1'), {
          runId: 'r1',
          ownerUserId: ME,
          startedAt: at,
          starts: 1,
        }),
        entity('overseerEntry', overseerRowId(ME, 'e1'), {
          entryId: 'e1',
          runId: 'r1',
          ownerUserId: ME,
          kind: 'blocked',
          state: 'open',
          body: 'Which price?',
          createdAt: at,
        }),
        row('blocked', {
          kind: 'overseer-blocked',
          subjectKind: 'session',
          subjectId: 'overseer',
          subjectAnchor: 'e1',
        }),
      ],
    })
    render(<NoticeTray />)
    // It counts in "needs you" beside the bell; the bell counts unread notices only.
    expect(count()).toBeNull()
    fireEvent.click(screen.getByTestId('notice-tray'))
    expect(screen.queryByTestId('notice-row')).toBeNull()
    screen.getByText('Needs you · answer')
    fireEvent.click(screen.getByText('Overseer · Which price?'))
    expect(h.actions.openOverseer).toHaveBeenCalledWith('e1')
  })

  it('"Mark all read" asks the server, and the count clears when the reads arrive', () => {
    pool.apply({ type: 'replace', rows: [row('a'), row('b')] })
    render(<NoticeTray />)
    fireEvent.click(screen.getByTestId('notice-tray'))
    fireEvent.click(screen.getByTestId('notice-mark-all'))
    expect(h.markAll).toHaveBeenCalledWith(h.actions.trpc)

    act(() => {
      pool.apply({
        type: 'update',
        rows: [
          row('a', { readAt: '2026-11-13T00:01:00.000Z' }),
          row('b', { readAt: '2026-11-13T00:01:00.000Z' }),
        ],
      })
    })
    expect(count()).toBeNull()
    expect((screen.getByTestId('notice-mark-all') as HTMLButtonElement).disabled).toBe(true)
  })
})
