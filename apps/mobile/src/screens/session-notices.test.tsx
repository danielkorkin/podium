/**
 * WHAT A SESSION SAYS ABOUT ITSELF IS SAID ON EVERY SCREEN THAT HOSTS IT (POD-131). A task tapped in
 * the list opens the mission screen, a new task its session screen; both show one conversation.
 */
import { EMPTY_FIRST_TASK_DRAFT } from '@podium/client-core/first-task-draft'
import { FIRST_TASK_ACTIVATION_DRAFT_KEY } from '@podium/client-core/ui-state'
import { fullDevice } from '@podium/client-graph/full-device-fixture'
import { asUserId } from '@podium/model'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandEffect, issueRow, sessionRow } from '../../harness/command-status-fixture'
import { seedIssueFixtures } from '../client/issue-fixtures'
import { createMobileTestReplica } from '../client/test-replica'
import { renderWithMobileStore } from '../client/test-support'

const nav = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: async () => {},
  selectionAsync: async () => {},
}))
vi.mock('expo-router', () => {
  const router = { push: nav.push, back() {}, replace() {}, dismissTo() {}, canGoBack: () => true }
  const navigation = { addListener: () => () => {}, dispatch() {} }
  return {
    router,
    useRouter: () => router,
    useNavigation: () => navigation,
    useLocalSearchParams: () => ({ missionId: 'task', sessionId: 'seat' }),
  }
})
vi.mock('expo-router/react-navigation', async () => ({
  HeaderHeightContext: (await import('react')).createContext<number | undefined>(undefined),
  usePreventRemove: () => {},
}))
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 34, left: 0 }),
}))
vi.mock('../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }))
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
vi.mock('../components/TaskSheet', () => ({ TaskSheet: () => null }))
vi.mock('../components/ArtifactViewer', () => ({ ArtifactViewer: () => null }))
vi.mock('../components/WorkIssueMenu', () => ({ WorkIssueMenu: () => null }))
vi.mock('../components/Composer', () => ({ Composer: () => null }))
// Its footer holds a stopped session's recovery; the button stands for a question card's.
vi.mock('../components/TranscriptList', async () => {
  const { useOpenTerminal } = await import('../components/open-terminal')
  return {
    TranscriptList: ({ footer }: { footer?: ReactNode }) => {
      const openTerminal = useOpenTerminal()
      return (
        <>
          {openTerminal ? (
            <button type="button" onClick={openTerminal}>
              Answer in terminal
            </button>
          ) : null}
          {footer}
        </>
      )
    },
  }
})
const { MissionScreen } = await import('./MissionScreen')
const { SessionScreen } = await import('./SessionScreen')

afterEach(() => {
  cleanup()
  nav.push.mockReset()
})

const setup = (effect: object, result: object | null = null) => ({
  ...commandEffect('running'),
  id: 'eff_setup',
  kind: 'worktree.setup',
  issueId: 'task',
  effect,
  result,
})
const review = {
  hash: 'a'.repeat(64),
  commands: { copy: ['.env'], setupTimeoutSeconds: 600, teardownTimeoutSeconds: 120 },
  scripts: [],
}

describe.each([
  ['mission', MissionScreen],
  ['session', SessionScreen],
] as const)('on the %s screen', (_name, Host) => {
  async function mount(effects: readonly object[], session: object = {}) {
    const replica = createMobileTestReplica()
    replica.applySnapshot('sessions', [{ ...sessionRow, ...session }] as never)
    seedIssueFixtures(
      replica,
      [{ ...issueRow, stage: 'in_progress', closedReason: null }] as never,
      asUserId('user:test'),
    )
    replica.applySnapshot('effects', effects as never)
    replica.applySnapshot('messageRecords', [])
    replica.finishBootstrap()
    const app = await renderWithMobileStore(<Host />, {
      replica,
      api: {
        sessions: { transcriptRead: { query: async () => ({ items: [], hasMore: false }) } },
      },
    })
    act(() => {
      if (app.pool) fullDevice(app.pool)
    })
    await screen.findByTestId('conversation-viewport')
    return { ...app, replica }
  }

  it('says once that project setup waits for approval, then that it runs, then nothing', async () => {
    const { replica } = await mount([
      setup({ status: 'failed', error: { code: 'needs-approval', message: '' } }, { review }),
    ])
    expect(await screen.findAllByTestId('session-setup')).toHaveLength(1)
    expect(screen.getAllByText(/Waiting for your approval/)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(nav.push).toHaveBeenLastCalledWith('/issue/task')

    await act(async () =>
      replica.applySnapshot('effects', [setup({ status: 'running', stage: 'running' })] as never),
    )
    expect(screen.queryByText(/Waiting for your approval/)).toBeNull()
    expect(screen.getAllByTestId('session-setup')).toHaveLength(1)

    await act(async () =>
      replica.applySnapshot('effects', [setup({ status: 'succeeded' })] as never),
    )
    await waitFor(() => expect(screen.queryByTestId('session-setup')).toBeNull())
  })

  it("shows the session's own commands", async () => {
    await mount([{ ...commandEffect('failed', 'session'), sessionId: 'seat' }])
    expect(await screen.findAllByTestId('command-status-eff_free')).toHaveLength(1)
  })
  it("opens the session's terminal from a question card", async () => {
    await mount([])
    fireEvent.click(await screen.findByRole('button', { name: 'Answer in terminal' }))
    expect(nav.push).toHaveBeenLastCalledWith('/session/seat/terminal')
  })

  it('takes the text of a failed start back to New Task', async () => {
    const { runtime } = await mount([], { status: 'exited', exitCode: 1 })
    await act(async () =>
      runtime.deviceState.set(
        FIRST_TASK_ACTIVATION_DRAFT_KEY,
        JSON.stringify({ ...EMPTY_FIRST_TASK_DRAFT, title: 'A long prompt', returnedFrom: 'seat' }),
      ),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Edit and try again' }))
    expect(nav.push).toHaveBeenLastCalledWith('/new-issue')
  })
})
