import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UndoHold } from '../lib/undo-hold'

const state = vi.hoisted(() => ({ hold: null as unknown as UndoHold, path: '/work' }))
vi.mock('expo-router', () => ({ usePathname: () => state.path }))
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 50, bottom: 34, left: 0, right: 0 }),
}))
vi.mock('../hooks/useKeyboardHeight', () => ({ useKeyboardHeight: () => 0 }))
vi.mock('../theme/haptics', () => ({ haptic: { threshold: vi.fn(), failed: vi.fn() } }))
vi.mock('../client/undo-hold', () => ({
  useHeldSends: () => ({
    hold: state.hold,
    entries: useSyncExternalStore(state.hold.subscribe, state.hold.getSnapshot),
  }),
}))
const { UndoBarHost } = await import('./UndoBarHost')

const send = vi.fn(async () => {})
beforeEach(() => {
  vi.useFakeTimers()
  let disk: string | null = null
  let ids = 0
  state.hold = new UndoHold({
    owner: 'server:member',
    read: () => disk,
    write: (value) => {
      disk = value
    },
    newId: () => `send-${++ids}`,
  })
  state.hold.register('answer', { final: false, stillOpen: () => true, send })
  state.hold.register('merge', { final: true, stillOpen: () => true, send })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  send.mockClear()
})

const answer = { kind: 'answer', subject: 'q1', payload: {}, message: 'Answer: Keep the edit' }

it('takes an answer back while the bar is up, and sends nothing', async () => {
  render(<UndoBarHost />)
  act(() => void state.hold.hold(answer))
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  await act(async () => vi.advanceTimersByTime(60_000))
  expect(send).not.toHaveBeenCalled()
  expect(screen.queryByRole('button')).toBeNull()
})

it('sends once when nobody presses Undo', async () => {
  render(<UndoBarHost />)
  act(() => void state.hold.hold(answer))
  await act(async () => vi.advanceTimersByTimeAsync(7_000))
  expect(send).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
})

it('asks before a merge that is late, instead of sending it', async () => {
  render(<UndoBarHost />)
  act(() => state.hold.setOnline(false))
  act(() => void state.hold.hold({ ...answer, kind: 'merge', message: 'Merge “Dark mode”' }))
  await act(async () => vi.advanceTimersByTimeAsync(7_000))
  await act(async () => {
    state.hold.setOnline(true)
    await vi.advanceTimersByTimeAsync(60_000)
  })
  expect(send).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Do it now' }))
  })
  expect(send).toHaveBeenCalledTimes(1)
})

it('tells VoiceOver once that it can be undone', () => {
  const os = Platform.OS
  Platform.OS = 'ios'
  const say = vi.fn()
  AccessibilityInfo.announceForAccessibility = say
  try {
    const view = render(<UndoBarHost />)
    act(() => void state.hold.hold(answer))
    view.rerender(<UndoBarHost />)
    expect(say).toHaveBeenCalledTimes(1)
    expect(say.mock.calls[0]?.[0]).toMatch(/Keep the edit.*Undo/)
  } finally {
    Platform.OS = os
  }
})
