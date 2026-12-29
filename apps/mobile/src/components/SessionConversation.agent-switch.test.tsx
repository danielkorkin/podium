/** Going on with another agent or model from the phone's chat (POD-137), through the real composer,
 *  sheet, command and pool. */
import type { SessionView } from '@podium/client-core/session-values'
import type { MachineWire } from '@podium/model'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderWithMobileStore } from '../client/test-support'

afterEach(cleanup)

vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Error: 'error' },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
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
vi.mock('./LaunchPlaceholders', () => ({
  BootstrapCrossfade: ({ children }: { children: ReactNode }) => <>{children}</>,
  TranscriptSkeleton: () => null,
}))
vi.mock('./PullToRefreshBoundary', () => ({
  PullToRefreshBoundary: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('./SessionLifecycle', () => ({ MobileSessionLifecycle: () => null }))
vi.mock('./TaskSheet', () => ({ TaskSheet: () => null }))
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: () => null }))
vi.mock('./TranscriptList', () => ({ TranscriptList: () => null }))
// The sheet's own slide is not under test: it is gone as soon as it is told to close.
vi.mock('./BottomSheet', async () => {
  const { useEffect } = await import('react')
  return {
    BottomSheet: (props: {
      visible: boolean
      onClose: () => void
      head?: ReactNode
      children?: ReactNode
      virtualizedContent?: (scroll: boolean) => ReactNode
    }) => {
      useEffect(() => {
        if (!props.visible) props.onClose()
      }, [props.visible])
      if (!props.visible) return null
      return (
        <>
          {props.head}
          {props.children}
          {props.virtualizedContent?.(true)}
        </>
      )
    },
  }
})

const { SessionConversation } = await import('./SessionConversation')

const session = {
  sessionId: 'sess-old',
  agentKind: 'claude-code',
  cwd: '/repo',
  status: 'live',
  title: 'Agent',
  machineId: 'studio',
  observedModel: 'claude-opus-5-5',
  configureFields: [],
  agentState: { phase: 'idle', since: '2026-12-28T12:00:00.000Z' },
} as unknown as SessionView

const machine = {
  id: 'studio',
  name: 'Studio',
  online: true,
  use: 'granted',
  serviceAssignment: { server: false, agentExecution: true },
  availability: { daemon: true, server: false, supervisor: false, epoch: 'e' },
  inventory: {
    os: 'linux',
    arch: 'x64',
    runtimeDrivers: [],
    agents: ['claude-code', 'codex'].map((kind) => ({
      kind,
      installed: true,
      login: { state: 'in' },
    })),
  },
} as unknown as MachineWire

interface Created {
  id: string
  kind: string
  input: Record<string, unknown>
}

async function open(over: Partial<SessionView> = {}, refuse?: Error) {
  const created: Created[] = []
  const sendText = vi.fn(async () => ({ ok: true }))
  const onOpenSession = vi.fn()
  const mounted = await renderWithMobileStore(
    <SessionConversation
      session={{ ...session, ...over }}
      issue={undefined}
      onOpenSession={onOpenSession}
    />,
    {
      sessions: [{ ...session, ...over }],
      machines: [machine],
      fullDevice: true,
      api: {
        sessions: {
          transcriptRead: { query: async () => ({ items: [], hasMore: false }) },
          sendText: { mutate: sendText },
        },
        // The switch arrives as `effects.create`, on the server's one entry point.
        sync: {
          submit: {
            mutate: async ({ input }: { input: Created }) => {
              if (refuse) throw refuse
              created.push(input)
              return {
                outcome: 'applied',
                result: { id: input.id },
                receipt: { feedId: 'f', epoch: 'e', seq: 0 },
                replayed: false,
              }
            },
          },
        },
      },
    },
  )
  const field = await waitFor(() => {
    const found = document.querySelector('textarea')
    if (!found) throw new Error('no composer yet')
    return found
  })
  /** The record as the feed brings it. */
  const record = (
    effect: { status: string; error?: { code: string; message: string } },
    over: Record<string, unknown> = {},
  ) =>
    act(async () => {
      const sent = created[0]
      if (!sent || !mounted.pool) throw new Error('nothing was sent')
      mounted.pool.apply({
        type: 'update',
        rows: [
          {
            kind: 'effect',
            id: sent.id,
            value: {
              id: sent.id,
              kind: sent.kind,
              target: { kind: 'session', id: 'sess-old' },
              sessionId: 'sess-old',
              input: sent.input,
              createdAt: '2026-12-28T12:01:00.000Z',
              updatedAt: '2026-12-28T12:01:00.000Z',
              effect: { ...effect, attempts: 1 },
              cancelRequested: false,
              revision: 1,
              ...over,
            } as never,
          },
        ],
      })
    })
  return { field, created, sendText, onOpenSession, record }
}
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send' })
const off = (node: HTMLElement) =>
  node.hasAttribute('disabled') || node.getAttribute('aria-disabled') === 'true'

async function armCodex() {
  fireEvent.click(await button(/^Agent and model/))
  fireEvent.click(await button(/^Agent, /))
  fireEvent.click(await button(/^Codex/))
  await waitFor(() => expect(screen.getByRole('button', { name: /^Agent, Codex/ })).toBeTruthy())
  fireEvent.click(await button('Done'))
  await screen.findByText('Next message goes to Codex')
}

it('sends the next message to the picked agent, keeps the text until then, and opens its session', async () => {
  const { field, created, sendText, onOpenSession, record } = await open()
  await armCodex()
  expect(created).toEqual([])

  fireEvent.change(field, { target: { value: 'finish the size limit' } })
  fireEvent.click(send())
  fireEvent.click(send())
  await waitFor(() => expect(created).toHaveLength(1))
  expect(created[0]).toMatchObject({
    kind: 'session.switch-agent',
    input: { agentKind: 'codex', text: 'finish the size limit' },
  })
  expect(field.value).toBe('finish the size limit')
  expect(off(send())).toBe(true)

  await record({ status: 'pending' })
  expect(screen.getByText('Switching to Codex')).toBeTruthy()
  expect(await button('Cancel')).toBeTruthy()
  expect(off(send())).toBe(true)

  await record({ status: 'succeeded' }, { result: { sessionId: 'sess-new' } })
  await waitFor(() => expect(field.value).toBe(''))
  expect(onOpenSession).toHaveBeenCalledExactlyOnceWith('sess-new')
  expect(sendText).not.toHaveBeenCalled()
})

it('keeps the pick and the text when the switch failed, and says why', async () => {
  const { field, created, onOpenSession, record } = await open()
  await armCodex()
  fireEvent.change(field, { target: { value: 'go on' } })
  fireEvent.click(send())
  await waitFor(() => expect(created).toHaveLength(1))
  await record({ status: 'failed', error: { code: 'refused', message: 'Codex is signed out.' } })
  expect(await screen.findByText('Not switched')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('Codex is signed out')
  expect(field.value).toBe('go on')
  expect(off(send())).toBe(false)
  expect(onOpenSession).not.toHaveBeenCalled()

  fireEvent.click(await button('Undo'))
  expect(screen.queryByText('Not switched')).toBeNull()
  expect(screen.getByTestId('session-model').textContent).toContain('Opus 5.5')
})

it('keeps the text when the server refused it at once', async () => {
  const { field } = await open({}, new Error('This session is archived.'))
  await armCodex()
  fireEvent.change(field, { target: { value: 'go on' } })
  fireEvent.click(send())
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('archived'))
  expect(field.value).toBe('go on')
})

it('changes nothing when the sheet is cancelled', async () => {
  await open()
  fireEvent.click(await button(/^Agent and model/))
  fireEvent.click(await button(/^Agent, /))
  fireEvent.click(await button(/^Codex/))
  await waitFor(() => expect(screen.getByRole('button', { name: /^Agent, Codex/ })).toBeTruthy())
  fireEvent.click(await button('Cancel'))
  await waitFor(() => expect(screen.queryByText('Switch')).toBeNull())
  expect(screen.queryByText('Next message goes to Codex')).toBeNull()
})
