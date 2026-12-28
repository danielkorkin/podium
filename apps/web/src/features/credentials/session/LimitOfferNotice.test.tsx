import type { LimitOffer } from '@podium/commands'
import { asCredentialId, asSessionId } from '@podium/model'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LimitOfferNotice, LimitOfferNoticeView } from './LimitOfferNotice'
import { LimitOfferModel, type LimitOfferPort, limitOfferTrigger } from './limit-offer-model'

afterEach(cleanup)

// The mounted notice's surroundings: the two routes, and the pool's trigger.
const app = vi.hoisted(() => ({
  read: vi.fn(),
  choose: vi.fn(),
  navigateToSession: vi.fn(),
  trigger: 'stopped',
  readers: new Set<() => void>(),
}))
vi.mock('@podium/client-core/react', async (original) => ({
  ...(await original<object>()),
  useRequestClient: () => ({
    sessions: {
      limitOffer: { query: app.read },
      continueAfterLimit: { mutate: app.choose },
    },
  }),
  useUi: () => ({ navigateToSession: app.navigateToSession }),
}))
vi.mock('@/app/store-worklist-pool', async () => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (reader: () => void) => {
    app.readers.add(reader)
    return () => app.readers.delete(reader)
  }
  return { useWorklistPoolProjection: () => useSyncExternalStore(subscribe, () => app.trigger) }
})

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

function show(over: Partial<LimitOffer> = {}) {
  const onChoose = vi.fn()
  const onOpenSession = vi.fn()
  render(
    <LimitOfferNoticeView
      offer={{ ...offer, ...over }}
      agentKind="claude-code"
      now={NOW}
      onChoose={onChoose}
      onOpenSession={onOpenSession}
    />,
  )
  return { onChoose, onOpenSession }
}
const button = (name: RegExp) => screen.getByRole('button', { name })

describe('the offer of a used-up plan', () => {
  it('names each way on with what is left, and nothing where that is not known', () => {
    const { onChoose } = show()
    fireEvent.click(button(/Other plan.*62% left \(5-hour\)/))
    expect(onChoose).toHaveBeenLastCalledWith({ kind: 'credential', credentialId: PLAN })
    expect(button(/^Codex$/).textContent).not.toContain('%')
    fireEvent.click(button(/^Codex$/))
    expect(onChoose).toHaveBeenLastCalledWith({
      kind: 'agent',
      agentKind: 'codex',
      credentialId: null,
    })
    fireEvent.click(button(/after the reset/))
    expect(onChoose).toHaveBeenLastCalledWith({ kind: 'wait' })
  })

  it('says that another agent is a new session with a summary', () => {
    show()
    expect(screen.getByText(/starts from a summary.*not the full conversation/)).toBeTruthy()
    cleanup()
    show({ agents: [] })
    expect(screen.queryByText(/not the full conversation/)).toBeNull()
  })

  it('shows the time it waits for, and a cancel', () => {
    const { onChoose } = show({ waitingUntil: '2026-12-28T09:01:00.000Z' })
    expect(screen.getByText(/sends one “continue” at/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /after the reset/ })).toBeNull()
    fireEvent.click(button(/Cancel/))
    expect(onChoose).toHaveBeenCalledWith({ kind: 'cancel-wait' })
  })

  it('only says the provider’s words when no reset time is known', () => {
    const { resetsAt: _, ...unknown } = offer
    render(
      <LimitOfferNoticeView
        offer={{ ...unknown, text: 'Try again at 8:42 PM.', canWait: false }}
        agentKind="codex"
        now={NOW}
        onChoose={vi.fn()}
        onOpenSession={vi.fn()}
      />,
    )
    expect(screen.getByRole('status').textContent).toContain('Try again at 8:42 PM.')
    expect(screen.queryByRole('button', { name: /after the reset/ })).toBeNull()
  })

  it('offers no second choice while it moves, and the new session once it went on', () => {
    show({ moving: true, movingTo: NEXT })
    expect(screen.queryAllByRole('button')).toEqual([])
    cleanup()
    const { onOpenSession } = show({ continuedIn: NEXT })
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(button(/Open new session/))
    expect(onOpenSession).toHaveBeenCalledWith(NEXT)
  })
})

describe('the offer’s model', () => {
  const port = (over: Partial<LimitOfferPort> = {}): LimitOfferPort => ({
    read: vi.fn(async () => offer),
    choose: vi.fn(async () => ({})),
    ...over,
  })

  it('answers for the stop on screen and reads the offer again', async () => {
    const p = port()
    const model = new LimitOfferModel(p, SESSION)
    await model.load()
    await model.choose({ kind: 'wait' })
    expect(p.choose).toHaveBeenCalledWith({
      sessionId: SESSION,
      stop: offer.stop,
      choice: { kind: 'wait' },
    })
    expect(p.read).toHaveBeenCalledTimes(2)
  })

  it('sends one choice at a time, and says why one was refused', async () => {
    let refuse: (error: Error) => void = () => {}
    const choose = vi.fn(() => new Promise<never>((_resolve, reject) => (refuse = reject)))
    const model = new LimitOfferModel(port({ choose }), SESSION)
    await model.load()
    const first = model.choose({ kind: 'wait' })
    await model.choose({ kind: 'wait' })
    expect(choose).toHaveBeenCalledTimes(1)
    refuse(new Error('That agent is not signed in on this machine.'))
    await first
    expect(model).toMatchObject({
      busy: false,
      error: 'That agent is not signed in on this machine.',
    })
  })

  it('makes no offer when it cannot be read', async () => {
    const model = new LimitOfferModel(
      port({ read: async () => Promise.reject(new Error('NOT_FOUND')) }),
      SESSION,
    )
    await model.load()
    expect(model.offer).toBeNull()
  })
})

describe('the notice on a session’s panel', () => {
  const stopped = {
    sessionId: SESSION,
    agentKind: 'claude-code',
    agentState: {
      phase: 'errored' as const,
      since: offer.stop,
      workingMsTotal: 0,
      nativeSubagentCount: 0,
      error: { class: 'usage_limit', retryable: false, detail: 'usage limit reached' },
    },
  }

  it('asks nothing for a session that is not stopped on a used-up plan', () => {
    app.read.mockReset()
    const { container } = render(
      <LimitOfferNotice
        session={{
          ...stopped,
          agentState: {
            ...stopped.agentState,
            error: { class: 'rate_limit', retryable: true, detail: '429 Too Many Requests' },
          },
        }}
      />,
    )
    expect(container.textContent).toBe('')
    expect(app.read).not.toHaveBeenCalled()
  })

  it('reads the offer, sends the choice for that stop, and follows the session', async () => {
    app.read.mockReset().mockResolvedValue(offer)
    app.choose.mockReset().mockResolvedValue({ sessionId: NEXT })
    render(<LimitOfferNotice session={stopped} />)
    const codex = await screen.findByRole('button', { name: /^Codex$/ })
    app.read.mockResolvedValue({ ...offer, moving: true, movingTo: NEXT })
    await act(async () => {
      fireEvent.click(codex)
    })
    expect(app.choose).toHaveBeenCalledWith({
      sessionId: SESSION,
      stop: offer.stop,
      choice: { kind: 'agent', agentKind: 'codex', credentialId: null },
    })
    expect(screen.queryAllByRole('button')).toEqual([])
    // The new session arrived: the offer is read again.
    app.read.mockResolvedValue({ ...offer, continuedIn: NEXT })
    act(() => {
      app.trigger = 'started'
      for (const reader of app.readers) reader()
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Open new session' }))
    expect(app.navigateToSession).toHaveBeenCalledWith(NEXT)
  })

  it('shows by itself the wait that is saved while the card is open', async () => {
    vi.useFakeTimers()
    try {
      app.read.mockReset().mockResolvedValue({ ...offer, readAgainInMs: 13_000 })
      const { unmount } = render(<LimitOfferNotice session={stopped} />)
      await act(async () => {})
      expect(button(/after the reset/)).toBeTruthy()
      // Nothing it holds changes: neither the session nor the focus.
      app.read.mockResolvedValue({ ...offer, waitingUntil: '2026-12-28T09:01:00.000Z' })
      await act(async () => await vi.advanceTimersByTimeAsync(12_900))
      expect(app.read).toHaveBeenCalledTimes(1)
      await act(async () => await vi.advanceTimersByTimeAsync(200))
      expect(screen.getByText(/sends one “continue” at/)).toBeTruthy()
      expect(button(/Cancel/)).toBeTruthy()
      // Decided: it asks no more.
      await act(async () => await vi.advanceTimersByTimeAsync(600_000))
      expect(app.read).toHaveBeenCalledTimes(2)
      unmount()
      // A card that left asks nothing.
      app.read.mockClear().mockResolvedValue({ ...offer, readAgainInMs: 13_000 })
      const left = render(<LimitOfferNotice session={stopped} />)
      await act(async () => {})
      left.unmount()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(app.read).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads again when the text of the same stop arrives', () => {
    const trigger = (detail: string) => {
      const agentState = { ...stopped.agentState, error: { ...stopped.agentState.error, detail } }
      const pool = { model: () => ({ agentState, status: 'live' }) }
      return limitOfferTrigger(pool as never, SESSION, undefined)
    }
    const before = trigger("You've hit your 5-hour limit")
    expect(trigger("You've hit your 5-hour limit")).toBe(before)
    expect(trigger("You've hit your 5-hour limit · resets 4am (UTC)")).not.toBe(before)
  })

  it('tells its host while the offer is on screen, and not when there is none', async () => {
    const onShown = vi.fn()
    app.read.mockReset().mockResolvedValue(null)
    const none = render(<LimitOfferNotice session={stopped} onShown={onShown} />)
    await act(async () => {})
    expect(onShown).not.toHaveBeenCalled()
    none.unmount()
    app.read.mockResolvedValue(offer)
    const { rerender } = render(<LimitOfferNotice session={stopped} onShown={onShown} />)
    await screen.findByRole('region', { name: 'Plan used up' })
    expect(onShown.mock.calls).toEqual([[true]])
    // The session went on: the notice leaves, and the card gets its Resume back.
    rerender(
      <LimitOfferNotice
        session={{ sessionId: SESSION, agentKind: 'claude-code' }}
        onShown={onShown}
      />,
    )
    expect(onShown.mock.calls).toEqual([[true], [false]])
  })
})
