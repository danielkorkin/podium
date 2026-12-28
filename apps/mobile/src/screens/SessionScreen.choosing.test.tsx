/** WHILE MY WRITTEN RULES CHOOSE THE AGENT (POD-64): the phone names none, and can cancel. */
import { EMPTY_FIRST_TASK_DRAFT, readFirstTaskDraft } from '@podium/client-core/first-task-draft'
import { keepSentTask } from '@podium/client-core/sent-task'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY } from '@podium/client-core/ui-state'
import { asIssueId, asMutationId, asSessionId, asUserId } from '@podium/model'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { choosingEffect, issueRow, sessionRow } from '../../harness/command-status-fixture'
import { seedIssueFixtures } from '../client/issue-fixtures'
import { createMobileTestReplica } from '../client/test-replica'
import { renderWithMobileStore } from '../client/test-support'

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  dismissTo: vi.fn(),
  params: {} as Record<string, string>,
}))
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
  selectionAsync: vi.fn(async () => {}),
}))
vi.mock('expo-router', () => ({
  useRouter: () => ({
    push: vi.fn(),
    back: vi.fn(),
    replace: nav.replace,
    dismissTo: nav.dismissTo,
    canGoBack: () => true,
  }),
  useLocalSearchParams: () => nav.params,
}))
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 34, left: 0 }),
}))
vi.mock('expo-blur', async () => {
  const { View } = await import('react-native')
  return { BlurView: (props: object) => <View {...props} /> }
})
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) => <>{children}</>,
}))
vi.mock('../components/LaunchPlaceholders', () => ({
  BootstrapCrossfade: ({ children }: { children: ReactNode }) => <>{children}</>,
  DetailSkeleton: () => null,
  TranscriptSkeleton: () => null,
}))
vi.mock('../components/PullToRefreshBoundary', () => ({
  PullToRefreshBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../components/SessionLifecycle', () => ({ MobileSessionLifecycle: () => null }))
vi.mock('../components/TaskSheet', () => ({ TaskSheet: () => null }))
vi.mock('../components/ArtifactViewer', () => ({ ArtifactViewer: () => null }))
// The composer's model label is one of the places that names the agent.
vi.mock('../components/Composer', () => ({
  Composer: ({ leading }: { leading?: ReactNode }) => <>{leading}</>,
}))
vi.mock('../components/TranscriptList', () => ({ TranscriptList: () => null }))
const { SessionScreen } = await import('./SessionScreen')
const { CancelledStarts } = await import('../components/CancelledStarts')
const { IssueChoosingAgentNote } = await import('../components/ChoosingAgentNote')
const { TaskSessions } = await import('../components/task-detail/TaskSessions')

afterEach(cleanup)
beforeEach(() => {
  nav.replace.mockReset()
  nav.dismissTo.mockReset()
  nav.params = { sessionId: 'seat', backTo: '/issue/task' }
})

async function mount(
  child: ReactElement,
  about: 'session' | 'issue' = 'session',
  submit = vi.fn(async (_envelope: { command: string }) => ({ outcome: 'applied', result: null })),
) {
  const replica = createMobileTestReplica()
  replica.applySnapshot('sessions', [
    { ...sessionRow, status: 'starting', agentKind: 'claude-code', model: 'claude-opus-5-5' },
  ] as never)
  seedIssueFixtures(
    replica,
    [{ ...issueRow, stage: 'in_progress', closedReason: null }] as never,
    asUserId('user:test'),
  )
  replica.applySnapshot('effects', [choosingEffect(about)] as never)
  replica.applySnapshot('messageRecords', [])
  replica.finishBootstrap()
  const app = await renderWithMobileStore(child, {
    replica,
    api: {
      sync: { submit: { mutate: submit } },
      sessions: {
        transcriptRead: { query: async () => ({ items: [], hasMore: false }) },
        // The cancelled placeholder leaves this phone, and its screen asks about its id.
        resolve: { query: async () => ({ kind: 'absent' }) },
      },
    },
  })
  const becomes = (status: string, stage = 'choosing-agent') =>
    act(async () =>
      replica.applySnapshot('effects', [choosingEffect(about, status, stage)] as never),
    )
  return { ...app, replica, submit, becomes }
}
const cancelButton = () => screen.findByRole('button', { name: 'Cancel start' })
const named = () => document.body.textContent ?? ''

it('names no agent until one is chosen', async () => {
  const { becomes } = await mount(<SessionScreen />)
  await screen.findByText('Choosing an agent with your written rules…')
  expect(named()).not.toMatch(/claude|opus/i)
  await becomes('running', 'starting')
  await waitFor(() => expect(named()).toMatch(/Claude.*Opus/))
  expect(screen.queryByTestId('choosing-agent')).toBeNull()
  expect(nav.replace).not.toHaveBeenCalled()
})

it('says when the start waits for project setup, and starts without it (POD-18)', async () => {
  const id = 'eff_worktree-setup_session-run:seat:first-start'
  const { submit, replica } = await mount(<SessionScreen />)
  await act(async () =>
    replica.applySnapshot('effects', [
      {
        ...choosingEffect('issue', 'running', 'running'),
        id,
        kind: 'worktree.setup',
      },
    ] as never),
  )
  await screen.findByText('The agent starts when project setup is finished…')
  fireEvent.click(screen.getByRole('button', { name: 'Start without setup' }))
  await screen.findByText('Cancelling project setup…')
  await waitFor(() =>
    expect(submit.mock.calls.map(([envelope]) => envelope)).toContainEqual(
      expect.objectContaining({
        command: 'effects.cancel',
        input: expect.objectContaining({ id }),
      }),
    ),
  )
})

it('cancels, and opens New Task with the text this phone sent', async () => {
  const { runtime, submit, becomes } = await mount(
    <>
      <CancelledStarts />
      <SessionScreen />
    </>,
  )
  await act(async () =>
    keepSentTask(runtime.deviceState, {
      ...EMPTY_FIRST_TASK_DRAFT,
      title: 'A long prompt',
      launchKind: 'draft',
      createIssueId: asIssueId('task'),
      createSessionId: asSessionId('seat'),
      createMutationId: asMutationId('m1'),
    }),
  )
  // The start is seen again once its text is held, as when New Task sends it.
  await becomes('running', 'starting')
  await becomes('running')
  fireEvent.click(await cancelButton())
  await screen.findByText('Cancelling the start…')
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'effects.cancel', input: { id: 'eff_start' } }),
    ),
  )
  expect(nav.replace).not.toHaveBeenCalled()
  await becomes('cancelled')
  await waitFor(() =>
    expect(nav.replace).toHaveBeenCalledWith({
      pathname: '/new-issue',
      params: { backTo: '/issue/task', startCancelled: '1' },
    }),
  )
  expect(nav.replace).toHaveBeenCalledTimes(1)
  expect(readFirstTaskDraft(runtime.deviceState.get(FIRST_TASK_ACTIVATION_DRAFT_KEY)).title).toBe(
    'A long prompt',
  )
})

it('goes back when another device sent the start', async () => {
  const { becomes } = await mount(<SessionScreen />)
  await cancelButton()
  await becomes('cancelled')
  await waitFor(() => expect(nav.dismissTo).toHaveBeenCalledWith('/issue/task'))
  expect(nav.replace).not.toHaveBeenCalled()
})

it('says it in the chat of a start from a task too, and goes back to the task', async () => {
  const { becomes } = await mount(<SessionScreen />, 'issue')
  await cancelButton()
  expect(named()).not.toMatch(/claude|opus/i)
  await becomes('cancelled')
  await waitFor(() => expect(nav.dismissTo).toHaveBeenCalledWith('/issue/task'))
})

it('says why a cancel was refused, and offers it again', async () => {
  await mount(
    <SessionScreen />,
    'session',
    vi.fn(async () => {
      throw new Error('Already started')
    }) as never,
  )
  fireEvent.click(await cancelButton())
  expect((await screen.findByRole('alert')).textContent).toBeTruthy()
  expect((await cancelButton()).getAttribute('aria-disabled')).not.toBe('true')
})

it('a task says it too, with the same cancel', async () => {
  const { submit, becomes } = await mount(<IssueChoosingAgentNote issueId="task" />, 'issue')
  fireEvent.click(await cancelButton())
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'effects.cancel', input: { id: 'eff_start' } }),
    ),
  )
  await becomes('cancelled')
  await waitFor(() => expect(screen.queryByTestId('choosing-agent')).toBeNull())
})

it("a task's session row names no agent or model while its agent is chosen", async () => {
  const { becomes } = await mount(
    <TaskSessions
      issue={{ id: 'task' } as never}
      sessions={[{ sessionId: 'seat' } as never]}
      onOpenSession={() => {}}
    />,
  )
  const row = await screen.findByRole('button', { name: /Search index agent/ })
  expect(row.getAttribute('aria-label')).not.toMatch(/claude|opus/i)
  expect(row.textContent).not.toMatch(/claude|opus/i)
  await becomes('running', 'starting')
  await waitFor(() => expect(row.getAttribute('aria-label')).toMatch(/Claude.*Opus/))
})
