import { knownReading } from '@podium/client-core/live'
import { asUserId } from '@podium/model'
import {
  commandStatusText,
  worktreeFreeStatus,
  worktreeRemoveStatus,
} from '@podium/protocol/command-status'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { router } from 'expo-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  commandEffect,
  commandSceneInput,
  commandStates,
  commandStatusFixture,
  issueRow,
  sessionRow,
} from '../../harness/command-status-fixture'
import { seedIssueFixtures } from '../client/issue-fixtures'
import { createMobileTestReplica } from '../client/test-replica'
import { renderWithMobileStore } from '../client/test-support'
import {
  CommandStatusStrip,
  IssueCommandStatus,
  RemoveWorktreeAction,
  SessionCommandStatus,
  SessionSetup,
} from './CommandStatusStrip'

vi.mock('expo-router', () => ({ router: { push: vi.fn() } }))
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(async () => {}),
}))

const fixtures: ReturnType<typeof commandStatusFixture>[] = []
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const fixture of fixtures.splice(0)) fixture.dispose()
})
function fixture(...args: Parameters<typeof commandStatusFixture>) {
  const f = commandStatusFixture(...args)
  fixtures.push(f)
  return f
}

describe('phone command status', () => {
  it.each(
    commandStates.filter((state) => state !== 'idle' && state !== 'succeeded'),
  )('shows %s with exactly the shared web text', (state) => {
    const f = fixture(state)
    render(<CommandStatusStrip about={f.issue} onCancel={vi.fn()} onDismiss={vi.fn()} />)
    const text = commandStatusText(worktreeFreeStatus, commandSceneInput(state))
    const row = within(screen.getByTestId('command-status-eff_free'))
    expect(row.getByText(text.title)).toBeTruthy()
    expect(row.getByText(text.line)).toBeTruthy()
    expect(row.getByText('build-box')).toBeTruthy()
    for (const detail of text.detail ?? [])
      expect(row.getByText(detail, { normalizer: (value) => value })).toBeTruthy()
    expect(row.queryByRole('button', { name: 'Cancel' }) !== null).toBe(
      f.issue.commandStatuses[0]?.canCancel,
    )
    expect(row.queryByRole('button', { name: 'Dismiss' }) !== null).toBe(
      f.issue.commandStatuses[0]?.canDismiss,
    )
  })

  it('removes a success from the strip at once', () => {
    const f = fixture('running')
    render(<CommandStatusStrip about={f.issue} onCancel={vi.fn()} onDismiss={vi.fn()} />)
    expect(screen.getByText('Removing the worktree')).toBeTruthy()
    act(() => f.setState('succeeded'))
    expect(screen.queryByTestId('command-status-strip')).toBeNull()
  })

  it('shows a project’s commands before they are allowed, and sends the hash shown (POD-18)', async () => {
    const f = fixture('failed')
    const hash = 'a'.repeat(64)
    act(() =>
      f.pool.apply({
        type: 'update',
        rows: [
          {
            kind: 'effect',
            id: 'eff_free',
            value: {
              ...commandEffect('failed'),
              kind: 'worktree.setup',
              issueId: 'task',
              effect: { status: 'failed', error: { code: 'needs-approval', message: 'Waiting.' } },
              result: {
                review: {
                  hash,
                  commands: {
                    copy: ['.env'],
                    setup: { posix: ['bun install'], windows: ['bun install'] },
                    setupTimeoutSeconds: 600,
                    teardownTimeoutSeconds: 120,
                  },
                  scripts: [],
                },
              },
            } as never,
          },
        ],
      }),
    )
    const onSetUp = vi.fn(async () => {})
    render(
      <CommandStatusStrip
        about={f.issue}
        onCancel={vi.fn()}
        onDismiss={vi.fn()}
        onSetUp={onSetUp}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Allow and run setup' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(screen.getByText('bun install')).toBeTruthy()
    expect(screen.getByText('.env')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Allow and run setup' }))
    await waitFor(() => expect(onSetUp).toHaveBeenCalledWith(hash))
  })

  it('a session says its setup waits for approval, and the way to review it is the task', () => {
    const f = fixture('idle')
    const ended = (code: string) =>
      f.pool.apply({
        type: 'update',
        rows: [
          {
            kind: 'effect',
            id: 'eff_setup',
            value: {
              ...commandEffect('failed'),
              id: 'eff_setup',
              kind: 'worktree.setup',
              issueId: 'task',
              effect: { status: 'failed', error: { code, message: '' } },
              result:
                code === 'needs-approval'
                  ? {
                      review: {
                        hash: 'a'.repeat(64),
                        commands: {
                          copy: ['.env'],
                          setupTimeoutSeconds: 600,
                          teardownTimeoutSeconds: 120,
                        },
                        scripts: [],
                      },
                    }
                  : { output: 'no lockfile' },
            } as never,
          },
        ],
      })
    act(() => ended('needs-approval'))
    const onSetUp = vi.fn(async () => {})
    const props = { session: f.session, onSetUp, onCancel: vi.fn(), onDismiss: vi.fn() }
    render(<SessionSetup {...props} />)
    expect(screen.getByText(/Waiting for your approval/)).toBeTruthy()
    expect(screen.getByText('The agent is not waiting for it.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(router.push).toHaveBeenLastCalledWith('/issue/task')
    act(() => ended('command-failed'))
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull()
    // Its output is long and this lies over the conversation.
    expect(screen.queryByText('no lockfile')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onSetUp).toHaveBeenCalledWith('task')
  })

  it('updates from the machine live value alone, without changing its command record', () => {
    const f = fixture('offline')
    render(<CommandStatusStrip about={f.issue} onCancel={vi.fn()} onDismiss={vi.fn()} />)
    const record = f.pool.row('effect', 'eff_free')
    expect(screen.getByText('Waiting for build-box (offline)')).toBeTruthy()
    act(() => f.setOnline(true))
    expect(screen.getByText('Queued on build-box')).toBeTruthy()
    act(() => f.setOnline(false))
    expect(screen.getByText('Waiting for build-box (offline)')).toBeTruthy()
    expect(f.pool.row('effect', 'eff_free')).toBe(record)
  })

  it('takes its action availability from the model while the record changes', () => {
    const f = fixture('queued')
    render(<CommandStatusStrip about={f.issue} onCancel={vi.fn()} onDismiss={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    act(() => f.setState('cancelling'))
    expect(screen.getByText('Cancelling…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
    act(() => f.setState('failed'))
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  it.each([
    ['open', { stage: 'review', closedReason: null }],
    ['no worktree', { worktreePath: null }],
    ['repository folder', { worktreePath: '/repo' }],
    ['deleted', { deletedAt: '2026-12-11T10:00:00.000Z' }],
  ])('does not offer removal for %s', (_name, patch) => {
    const f = fixture('idle')
    f.pool.apply({
      type: 'update',
      rows: [{ kind: 'issue', id: 'task', value: { ...issueRow, ...patch } }],
    })
    render(<RemoveWorktreeAction issue={f.issue} onRemove={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Remove worktree' })).toBeNull()
  })

  it('disables removal while either worktree removal kind is on its way', () => {
    const f = fixture('queued')
    render(<RemoveWorktreeAction issue={f.issue} onRemove={vi.fn()} />)
    expect(
      screen.getByRole('button', { name: 'Remove worktree' }).getAttribute('aria-disabled'),
    ).toBe('true')
    act(() =>
      f.pool.apply({
        type: 'update',
        rows: [
          {
            kind: 'effect',
            id: 'eff_free',
            value: {
              ...commandEffect('queued'),
              issueId: 'task',
              kind: worktreeRemoveStatus.kind,
            },
          },
        ],
      }),
    )
    expect(
      screen.getByRole('button', { name: 'Remove worktree' }).getAttribute('aria-disabled'),
    ).toBe('true')
    act(() => f.setState('failed'))
    expect(
      screen.getByRole('button', { name: 'Remove worktree' }).getAttribute('aria-disabled'),
    ).not.toBe('true')
  })

  it('surfaces a refused action with the server reason', async () => {
    const f = fixture('queued')
    render(
      <CommandStatusStrip
        about={f.issue}
        onCancel={async () => {
          throw new Error('Already started on the machine')
        }}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Already started on the machine')
  })
})

/** Full phone command wiring: the production runtime, pool and outbox. */
async function phone(target: 'issue' | 'session', state: 'queued' | 'failed' | 'idle' = 'queued') {
  const replica = createMobileTestReplica()
  replica.applySnapshot('sessions', [sessionRow] as never)
  seedIssueFixtures(replica, [issueRow] as never, asUserId('user:test'))
  replica.applySnapshot(
    'effects',
    state === 'idle' ? [] : ([commandEffect(state, target)] as never),
  )
  replica.applySnapshot('messageRecords', [])
  replica.applySnapshot('machines', [
    { id: 'build-box', name: 'build-box', hostname: 'build-box' },
  ] as never)
  replica.finishBootstrap()
  let releaseCreate: (() => void) | undefined
  const submit = vi.fn(async (envelope: { command: string }) => {
    if (envelope.command === 'effects.create')
      await new Promise<void>((resolve) => {
        releaseCreate = resolve
      })
    return { outcome: 'applied', result: null }
  })
  const view = await renderWithMobileStore(
    target === 'issue' ? (
      <IssueCommandStatus issueId="task" />
    ) : (
      <SessionCommandStatus sessionId="seat" />
    ),
    {
      replica,
      api: { sync: { submit: { mutate: submit } } },
    },
  )
  return { ...view, submit, releaseCreate: () => releaseCreate?.() }
}

it.each([
  'issue',
  'session',
] as const)('sends effects.cancel and effects.dismiss from the %s mount', async (target) => {
  const f = await phone(target)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  await waitFor(() =>
    expect(f.submit).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'effects.cancel', input: { id: 'eff_free' } }),
    ),
  )
  await act(async () =>
    f.replica.applySnapshot('effects', [commandEffect('failed', target)] as never),
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
  await waitFor(() =>
    expect(f.submit).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'effects.dismiss', input: { id: 'eff_free' } }),
    ),
  )
  await act(async () => f.replica.applySnapshot('effects', []))
  await waitFor(() => expect(screen.queryByTestId('command-status-eff_free')).toBeNull())
})

it.each([
  true,
  false,
])('queues removal and paints pending immediately with connection=%s', async (connected) => {
  const f = await phone('issue', 'idle')
  // The browser connectivity probe is the platform edge; the outbox and paint stay real.
  if (!connected) vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  fireEvent.click(await screen.findByRole('button', { name: 'Remove worktree' }))
  await screen.findByText('Waiting for the machine')
  expect(
    screen.getByRole('button', { name: 'Remove worktree' }).getAttribute('aria-disabled'),
  ).toBe('true')
  if (connected) {
    await waitFor(() =>
      expect(f.submit).toHaveBeenCalledWith(
        expect.objectContaining({
          command: 'effects.create',
          input: expect.objectContaining({
            kind: 'worktree.free',
            target: { kind: 'issue', id: 'task' },
            input: {},
          }),
        }),
      ),
    )
    await act(async () => f.releaseCreate())
  } else {
    expect(f.submit).not.toHaveBeenCalled()
    expect(f.runtime.services.outbox.queue.pending()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'effectCreate',
          input: expect.objectContaining({
            kind: 'worktree.free',
            target: { kind: 'issue', id: 'task' },
          }),
        }),
      ]),
    )
  }
})

it('the mounted phone changes its line from live machine presence without a server command', async () => {
  const f = await phone('issue')
  await act(async () => {
    f.runtime.live.applyTopic(
      'machine.condition',
      'build-box',
      knownReading({ online: false, since: null }, 0),
    )
  })
  await screen.findByText('Waiting for build-box (offline)')
  f.submit.mockClear()
  await act(async () =>
    f.runtime.live.applyTopic(
      'machine.condition',
      'build-box',
      knownReading({ online: true, since: null }, 1),
    ),
  )
  await screen.findByText('Queued on build-box')
  expect(f.submit).not.toHaveBeenCalled()
})

it('hands a conflict to an agent from the task, and says why when it cannot (POD-14)', async () => {
  const replica = createMobileTestReplica()
  const row = { ...issueRow, stage: 'review', closedReason: null }
  seedIssueFixtures(replica, [row] as never, asUserId('user:test'))
  replica.applySnapshot('sessions', [sessionRow] as never)
  replica.applySnapshot('messageRecords', [])
  replica.applySnapshot('machines', [])
  const stopped = {
    ...commandEffect('failed'),
    kind: 'issue.rebase',
    effect: { status: 'failed', attempts: 1, error: { code: 'conflict', message: 'conflict' } },
    result: { output: 'CONFLICT' },
  }
  replica.applySnapshot('effects', [stopped] as never)
  replica.finishBootstrap()
  const mutate = vi.fn(async (_input: { id: string; recordId: string }) => ({ sessionId: 'seat' }))
  mutate.mockRejectedValueOnce(new Error('The rebase is not in progress any more.'))
  await renderWithMobileStore(<IssueCommandStatus issueId="task" />, {
    replica,
    api: { issues: { resolveConflict: { mutate } } },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Resolve with agent' }))
  expect((await screen.findByRole('alert')).textContent).toContain('not in progress any more')
  fireEvent.click(screen.getByRole('button', { name: 'Resolve with agent' }))
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
  expect(mutate).toHaveBeenLastCalledWith({ id: 'task', recordId: 'eff_free' })
  // The record says who has it; the session is this person's own.
  await act(async () =>
    replica.applySnapshot('effects', [
      { ...stopped, result: { handedOver: { sessionId: 'seat', at: '2026-12-28T10:00:00.000Z' } } },
    ] as never),
  )
  expect(await screen.findByRole('button', { name: 'Handed to Search index agent' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Resolve with agent' })).toBeNull()
})
