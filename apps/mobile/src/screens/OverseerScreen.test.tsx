/** The Overseer on the phone (POD-166), over a device that holds only what a real start loads. */
import type { MobxPool } from '@podium/client-graph/pool'
import { createPoolProjection } from '@podium/client-graph/runtime-pool'
import {
  attachNotices,
  type EmptyDevice,
  openEmptyDevice,
} from '@podium/client-graph/test-support/empty-device.test.fixture'
import { OVERSEER_ANSWER_IN_SESSION, overseerRowId } from '@podium/model/browser'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ReactNode, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  pool: null as MobxPool | null,
  item: undefined as string | undefined,
  push: vi.fn(),
  setPreferences: vi.fn(async () => {}),
  submit: vi.fn(async (_envelope: unknown) => ({
    outcome: 'applied',
    result: { outcome: 'heard' },
    receipt: { feedId: 'f', epoch: 'e', seq: 1 },
    replayed: false,
  })),
}))
vi.mock('../client/mobile-pool', () => ({
  useMobilePool: () => state.pool,
  useMobilePoolProjection: <T,>(read: (pool: MobxPool) => T, empty: T): T => {
    const pool = state.pool
    const projection = useMemo(() => (pool ? createPoolProjection(pool, read) : null), [read])
    return useSyncExternalStore(
      projection?.subscribe ?? (() => () => {}),
      projection?.getSnapshot ?? (() => empty),
    )
  },
}))
vi.mock('../client/hooks', () => {
  const trpc = { sync: { submit: { mutate: state.submit } } }
  return { useTrpc: () => trpc }
})
vi.mock('@podium/client-core/react', async (original) => {
  const commands = { preferences: { setPreferences: state.setPreferences } }
  return { ...(await original<object>()), useCommands: () => commands }
})
vi.mock('expo-router', () => {
  const router = { push: state.push, back: vi.fn(), replace: vi.fn(), canGoBack: () => true }
  return { useRouter: () => router, useLocalSearchParams: () => ({ item: state.item }) }
})
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
vi.mock('react-native-svg', () => {
  const Nothing = () => null
  return { default: Nothing, Circle: Nothing, Path: Nothing }
})
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(async () => {}),
}))
vi.mock('../components/RichMarkdown', async () => {
  const { Text } = await import('react-native')
  return { RichMarkdown: ({ text }: { text: string }) => <Text>{text}</Text> }
})
// The real sheet says that it closed once its exit is over: a pressed row runs only then.
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: function BottomSheet(props: {
    visible: boolean
    onClose: () => void
    children: ReactNode
  }) {
    const { visible, onClose } = props
    const was = useRef(visible)
    useEffect(() => {
      if (was.current && !visible) onClose()
      was.current = visible
    }, [visible, onClose])
    return visible ? props.children : null
  },
}))

const { OverseerScreen } = await import('./OverseerScreen')
const { OverseerRow } = await import('../components/OverseerRow')

const ME = 'u-ada'
const RUNS = `overseerRun.ofOwner{"ownerUserId":"${ME}"}`
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

let device: EmptyDevice | undefined
beforeEach(() => {
  state.item = undefined
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  device?.dispose()
  state.pool = null
})

type World = NonNullable<Parameters<typeof openEmptyDevice>[0]>['world']
async function show(view: ReactNode, away: boolean, run: object | null = {}, more?: World) {
  device = await openEmptyDevice({
    world: (server) => {
      server.put('userPreferences', ME, { userId: ME, 'away.enabled': away })
      more?.(server)
      if (run === null) return
      server.put('overseerRun', overseerRowId(ME, 'r1'), {
        runId: 'r1',
        ownerUserId: ME,
        startedAt: ago(300),
        starts: 1,
        sessionId: 'overseer',
        ...run,
      })
      const put = (entryId: string, kind: string, body: string, more: object) =>
        server.put('overseerEntry', overseerRowId(ME, entryId), {
          entryId,
          runId: 'r1',
          ownerUserId: ME,
          kind,
          body,
          createdAt: ago(200),
          ...more,
        })
      put('e1', 'held', 'Merge the changelog?', { state: 'open', options: ['Merge it'] })
      put('e2', 'blocked', 'Which price?', {
        state: 'open',
        options: ['Nine', 'Ten'],
        issueId: 'i1',
      })
      put('e3', 'blocked', 'Which region?', { state: 'answered', answer: 'The near one' })
      put('e4', 'decided', 'Ran the optimiser.', { why: 'It is safe.' })
    },
  })
  await attachNotices(device)
  state.pool = device.pool
  render(view)
  await act(async () => device?.untilIdle())
  return device
}
const press = async (name: string | RegExp) => {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
  // A sheet runs the pressed row one macrotask after it closed.
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}

describe('the Overseer on the phone', () => {
  it('while away: the blocked item is open, and a picked answer goes out without ending away mode', async () => {
    await show(<OverseerScreen />, true)
    expect(screen.getByRole('button', { name: 'Blocked on you: Which price?' })).toBeTruthy()
    expect(screen.queryByText('Merge it')).toBeNull()
    await act(async () => void fireEvent.click(screen.getByRole('radio', { name: 'Ten' })))
    expect(state.submit).not.toHaveBeenCalled()
    await press('Send answer')
    expect(state.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'overseer.answerItem',
        input: expect.objectContaining({ answer: 'Ten' }),
      }),
    )
    expect(screen.getByText('Answer sent.')).toBeTruthy()
    expect(state.setPreferences).not.toHaveBeenCalled()
    await press('Open task')
    expect(state.push).toHaveBeenCalledWith('/issue/i1')
  })

  it('opens at the item a notice names, and says when it was already answered', async () => {
    state.item = 'e1'
    await show(<OverseerScreen />, true)
    expect(screen.getByText('Merge it')).toBeTruthy()
    expect(screen.queryByText('Ten')).toBeNull()
    cleanup()
    device?.dispose()
    state.item = 'e3'
    await show(<OverseerScreen />, true)
    expect(screen.getByText('Already answered: Which region?')).toBeTruthy()
  })

  it('writes to the Overseer, and ends away mode with "I’m back"', async () => {
    await show(<OverseerScreen />, true)
    fireEvent.change(screen.getByLabelText('Write to the Overseer'), {
      target: { value: 'Billing first.' },
    })
    await press('Send')
    expect(state.submit).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'overseer.write' }),
    )
    await press('I’m back')
    expect(state.setPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ 'away.enabled': false }),
    )
  })

  it('welcomes the person back with the handover and what was decided', async () => {
    await show(<OverseerScreen />, false, { endedAt: ago(5), handover: 'All is done.' })
    expect(screen.getByText('Welcome back')).toBeTruthy()
    expect(screen.getByText('All is done.')).toBeTruthy()
    expect(screen.getByText('Ran the optimiser.')).toBeTruthy()
    expect(screen.queryAllByTestId('overseer-log-entry')).toHaveLength(0)
    await press('Show the full log')
    expect(screen.queryAllByTestId('overseer-log-entry')).toHaveLength(4)
  })

  it('leaves with this time’s choices, instructions and end in one edit', async () => {
    await show(<OverseerScreen />, false, null)
    await press('I’m leaving')
    fireEvent.change(screen.getByLabelText('Anything for this time?'), {
      target: { value: 'Ship nothing.' },
    })
    await press(/^Plans/)
    await press(/^Hold/)
    await press(/^End away mode/)
    await press(/^12:00/)
    await press('Leave now')
    expect(state.setPreferences).toHaveBeenCalledTimes(1)
    expect(state.setPreferences).toHaveBeenCalledWith({
      'away.enabled': true,
      'away.thisTime.policy': { plans: 'hold' },
      'away.thisTime.instructions': 'Ship nothing.',
      'away.thisTime.until': expect.stringMatching(/Z$/),
    })
    expect(screen.queryByText('Leave now')).toBeNull()
  })
})

describe('what can be answered only in its session', () => {
  const agent = (sessionId: string, name: string) => ({
    sessionId,
    name,
    agentKind: 'claude-code',
    cwd: '/work',
    status: 'live',
    archived: false,
    createdAt: ago(600),
    lastActiveAt: ago(1),
  })
  const ask = (id: string, sessionId: string, more: object = {}) => ({
    id,
    sessionId,
    kind: 'permission',
    payload: {},
    answerable: 'keystroke-emulated',
    status: 'asked',
    askedAt: ago(9),
    answeredAt: null,
    answeredBy: null,
    answer: null,
    ...more,
  })

  it('a waiting item shows the reason and "Open session", no answers and no text box', async () => {
    state.item = 'e5'
    await show(<OverseerScreen />, true, {}, (server) =>
      server.put('overseerEntry', overseerRowId(ME, 'e5'), {
        entryId: 'e5',
        runId: 'r1',
        ownerUserId: ME,
        kind: 'held',
        state: 'open',
        body: 'Run the build?',
        why: 'Podium has no way to answer it.',
        needs: OVERSEER_ANSWER_IN_SESSION,
        options: ['Yes'],
        issueId: 'i1',
        sessionId: 's1',
        createdAt: ago(100),
      }),
    )
    expect(screen.getByText('Podium has no way to answer it.')).toBeTruthy()
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByLabelText('Your answer')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send answer' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open task' })).toBeNull()
    await press('Open session')
    expect(state.push).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ sessionId: 's1' }) }),
    )
  })

  it('leaving says how many there are, opens each, and never stops the person', async () => {
    await show(<OverseerScreen />, false, null, (server) => {
      server.put('session', 's1', agent('s1', 'Pricing'))
      server.put('session', 's2', agent('s2', 'Search'))
      server.put('pendingInteraction', 'p1', ask('p1', 's1'))
      server.put('pendingInteraction', 'p2', ask('p2', 's2'))
    })
    await press('I’m leaving')
    expect(screen.getByText('2 prompts can only be answered in their own session')).toBeTruthy()
    await press(/^Pricing/)
    expect(state.push).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ sessionId: 's1' }) }),
    )
    await act(async () => {
      if (!device) return
      const from = device.server.head
      device.server.put('pendingInteraction', 'p1', ask('p1', 's1', { status: 'answered' }))
      await device.replica.receive(device.server.frameSince(from))
      await device.untilIdle()
    })
    expect(screen.getByText('1 prompt can only be answered in its own session')).toBeTruthy()
    await press('Leave now')
    expect(state.setPreferences).toHaveBeenCalledTimes(1)
  })

  it('leaving says nothing when there are none', async () => {
    await show(<OverseerScreen />, false, null)
    await press('I’m leaving')
    expect(screen.queryByText(/can only be answered/)).toBeNull()
  })
})

describe('its row on Work', () => {
  const row = () => screen.getByTestId('overseer-row').textContent
  it('says that something is blocked, and opens the screen', async () => {
    await show(<OverseerRow />, true)
    expect(row()).toBe('OverseerNeeds you')
    fireEvent.click(screen.getByTestId('overseer-row'))
    expect(state.push).toHaveBeenCalledWith('/overseer')
  })
  it('says "Away" without a blocked item', async () => {
    await show(<OverseerRow />, true, null)
    expect(row()).toBe('OverseerAway')
  })
  it('says nothing while the person is here, and loads no runs for it', async () => {
    const opened = await show(<OverseerRow />, false)
    expect(row()).toBe('Overseer')
    expect(opened.requestedKeys()).not.toContain(RUNS)
  })
})
