/** The phone's offer after a used-up plan (POD-52): its words, its model and its place in a chat. */
import type { SessionView } from '@podium/client-core/session-values'
import type { LimitOffer } from '@podium/commands'
import { asCredentialId, asSessionId } from '@podium/model'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LimitOfferModel,
  type LimitOfferPort,
  limitOfferTrigger,
} from '../client/limit-offer-model'
import { renderWithMobileStore } from '../client/test-support'
import { LimitOfferCardView } from './LimitOfferCard'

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
vi.mock('./PendingInteractionBand', () => ({
  PendingInteractionBand: ({ limitOfferShown }: { limitOfferShown?: boolean }) => (
    <span data-testid="band">{limitOfferShown ? 'offer shown' : 'no offer'}</span>
  ),
}))
vi.mock('./TaskSheet', () => ({ TaskSheet: () => null }))
vi.mock('./ArtifactViewer', () => ({ ArtifactViewer: () => null }))
// The feed's own rows are not under test; its end is.
vi.mock('./TranscriptList', () => ({
  TranscriptList: ({ footer }: { footer?: ReactNode }) => <>{footer}</>,
}))

const { SessionConversation } = await import('./SessionConversation')

const SESSION = asSessionId('00000000-0000-4000-8000-000000000001')
const NEXT = asSessionId('00000000-0000-4000-8000-000000000002')
const PLAN = asCredentialId('cred_00000000-0000-4000-8000-000000000001')
const NOW = Date.parse('2026-12-28T06:10:00.000Z')
const quota = { remainingPercent: 62, window: '5-hour', readAt: '2026-12-28T06:00:00.000Z' }
const offer: LimitOffer = {
  stop: '2026-12-28T06:10:00.000Z',
  resetsAt: '2026-12-28T09:00:00.000Z',
  credentials: [{ agentKind: 'claude-code', credentialId: PLAN, label: 'Other plan', quota }],
  agents: [{ agentKind: 'codex', credentialId: null }],
  canWait: true,
}
const button = (name: string) => screen.getByRole('button', { name })

function show(over: Partial<LimitOffer> = {}) {
  const onChoose = vi.fn()
  const onOpenSession = vi.fn()
  render(
    <LimitOfferCardView
      offer={{ ...offer, ...over }}
      agentKind="claude-code"
      now={NOW}
      onChoose={onChoose}
      onOpenSession={onOpenSession}
    />,
  )
  return { onChoose, onOpenSession }
}

describe('the phone card of a used-up plan', () => {
  it('names each way on with what is left, and nothing where that is not known', () => {
    const { onChoose } = show()
    fireEvent.click(button('Other plan, 62% left (5-hour)'))
    expect(onChoose).toHaveBeenLastCalledWith({ kind: 'credential', credentialId: PLAN })
    fireEvent.click(button('Codex'))
    expect(onChoose).toHaveBeenLastCalledWith({
      kind: 'agent',
      agentKind: 'codex',
      credentialId: null,
    })
    fireEvent.click(button('Continue here after the reset'))
    expect(onChoose).toHaveBeenLastCalledWith({ kind: 'wait' })
    expect(screen.getByText(/starts from a summary.*not the full conversation/)).toBeTruthy()
  })

  it('shows the time it waits for, and a cancel', () => {
    const { onChoose } = show({ waitingUntil: '2026-12-28T09:01:00.000Z' })
    expect(screen.getByText(/sends one “continue” at/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Continue here after the reset' })).toBeNull()
    fireEvent.click(button('Cancel'))
    expect(onChoose).toHaveBeenCalledWith({ kind: 'cancel-wait' })
  })

  it('gives the provider’s words when no reset time is known, and says when nothing can take over', () => {
    show({
      resetsAt: undefined,
      text: 'Try again at 8:42 PM.',
      canWait: false,
      credentials: [],
      agents: [],
    })
    expect(
      screen.getByText(
        'Try again at 8:42 PM. No other account or agent on this machine can take over.',
      ),
    ).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
  })

  it('offers no second choice while it moves, and the new session once it went on', () => {
    show({ moving: true, movingTo: NEXT })
    expect(screen.queryAllByRole('button')).toEqual([])
    cleanup()
    const { onOpenSession } = show({ continuedIn: NEXT })
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(button('Open new session'))
    expect(onOpenSession).toHaveBeenCalledWith(NEXT)
  })
})

describe('the phone offer’s model', () => {
  const port = (over: Partial<LimitOfferPort> = {}): LimitOfferPort => ({
    read: vi.fn(async () => offer),
    choose: vi.fn(async () => ({})),
    ...over,
  })

  it('sends one choice at a time for the stop on screen, and says why one was refused', async () => {
    let refuse: (error: Error) => void = () => {}
    const choose = vi.fn(() => new Promise<never>((_resolve, reject) => (refuse = reject)))
    const model = new LimitOfferModel(port({ choose }), SESSION)
    await model.load()
    const first = model.choose({ kind: 'wait' })
    await model.choose({ kind: 'wait' })
    expect(choose).toHaveBeenCalledExactlyOnceWith({
      sessionId: SESSION,
      stop: offer.stop,
      choice: { kind: 'wait' },
    })
    refuse(new Error('That agent is not signed in on this machine.'))
    await first
    expect(model).toMatchObject({
      busy: false,
      error: 'That agent is not signed in on this machine.',
    })
  })

  it('makes no offer it never read, and keeps one it did when the connection drops', async () => {
    const read = vi.fn(async (): Promise<LimitOffer | null> => Promise.reject(new Error('offline')))
    const model = new LimitOfferModel(port({ read }), SESSION)
    await model.load()
    expect(model.offer).toBeNull()
    read.mockResolvedValueOnce(offer)
    await model.load()
    await model.load()
    expect(model.offer).toBe(offer)
    read.mockResolvedValueOnce(null)
    await model.load()
    expect(model.offer).toBeNull()
  })
})

describe('the card in a chat', () => {
  const stopped = (error: object) =>
    ({
      sessionId: SESSION,
      agentKind: 'claude-code',
      cwd: '/repo',
      status: 'live',
      title: 'Agent',
      agentState: {
        phase: 'errored',
        since: offer.stop,
        workingMsTotal: 0,
        nativeSubagentCount: 0,
        error,
      },
    }) as unknown as SessionView
  const usedUp = stopped({ class: 'usage_limit', retryable: false, detail: 'usage limit reached' })
  const chat = (session: SessionView, limitOffer: unknown, continueAfterLimit: unknown) => {
    const onOpenSession = vi.fn()
    return renderWithMobileStore(
      <SessionConversation session={session} issue={undefined} onOpenSession={onOpenSession} />,
      {
        sessions: [session],
        api: {
          sessions: {
            transcriptRead: { query: async () => ({ items: [], hasMore: false }) },
            limitOffer: { query: limitOffer },
            continueAfterLimit: { mutate: continueAfterLimit },
          },
        },
      },
    ).then((view) => ({ ...view, onOpenSession }))
  }

  it('asks nothing for a short rate limit', async () => {
    const read = vi.fn(async () => offer)
    const short = stopped({ class: 'rate_limit', retryable: true, detail: '429' })
    await chat(short, read, vi.fn())
    await screen.findByTestId('conversation-composer-layer')
    expect(read).not.toHaveBeenCalled()
    expect(screen.queryByTestId('limit-offer-card')).toBeNull()
  })

  it('leaves the blocked-session card its Resume when no offer can be made', async () => {
    const read = vi.fn(async () => null)
    await chat(usedUp, read, vi.fn())
    await waitFor(() => expect(read).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.getByTestId('band').textContent).toBe('no offer')
  })

  it('shows by itself the wait that is saved while the card is open, and then asks no more', async () => {
    const read = vi.fn(async (): Promise<LimitOffer> => ({ ...offer, readAgainInMs: 150 }))
    await chat(usedUp, read, vi.fn())
    await screen.findByRole('button', { name: 'Continue here after the reset' })
    // Nothing the card holds changes: neither the session, the connection nor the focus.
    read.mockResolvedValue({ ...offer, waitingUntil: '2026-12-28T09:01:00.000Z' })
    await screen.findByText(/sends one “continue” at/)
    expect(button('Cancel')).toBeTruthy()
    const asked = read.mock.calls.length
    await act(async () => await new Promise((done) => setTimeout(done, 400)))
    expect(read).toHaveBeenCalledTimes(asked)
  })

  it('asks nothing more once the card has left', async () => {
    const read = vi.fn(async (): Promise<LimitOffer> => ({ ...offer, readAgainInMs: 150 }))
    const view = await chat(usedUp, read, vi.fn())
    await screen.findByTestId('limit-offer-card')
    view.unmount()
    const asked = read.mock.calls.length
    await new Promise((done) => setTimeout(done, 400))
    expect(read).toHaveBeenCalledTimes(asked)
  })

  it('reads again when the text of the same stop arrives', () => {
    const trigger = (detail: string) => {
      const { agentState, status } = stopped({ class: 'usage_limit', retryable: false, detail })
      return limitOfferTrigger(
        { model: () => ({ agentState, status }) } as never,
        SESSION,
        undefined,
      )
    }
    const before = trigger("You've hit your 5-hour limit")
    expect(trigger("You've hit your 5-hour limit")).toBe(before)
    expect(trigger("You've hit your 5-hour limit · resets 4am (UTC)")).not.toBe(before)
  })

  it('reads the offer, sends the choice for that stop, and opens the new session', async () => {
    const read = vi.fn(async (): Promise<LimitOffer> => offer)
    const choose = vi.fn(async () => {
      read.mockResolvedValue({ ...offer, continuedIn: NEXT })
      return { sessionId: NEXT }
    })
    const { onOpenSession } = await chat(usedUp, read, choose)
    const codex = await screen.findByRole('button', { name: 'Codex' })
    expect(screen.getByTestId('band').textContent).toBe('offer shown')
    await act(async () => {
      fireEvent.click(codex)
    })
    expect(choose).toHaveBeenCalledWith({
      sessionId: SESSION,
      stop: offer.stop,
      choice: { kind: 'agent', agentKind: 'codex', credentialId: null },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Open new session' }))
    await waitFor(() => expect(onOpenSession).toHaveBeenCalledWith(NEXT))
  })
})
