import { act, cleanup, render, waitFor } from '@testing-library/react'
import { SplashScreen } from 'expo-router'
import { type EffectCallback, useEffect } from 'react'
import { Animated, Text } from 'react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSearchLaunchTransition } from '../components/list-search-bar.ios'
import {
  LAUNCH_LOGO_AFTER_MS,
  LAUNCH_TRANSITION_BUDGET_MS,
  LaunchBoundary,
  useLaunchReadySignal,
} from './launch'

const motion = vi.hoisted(() => ({ reduced: true }))
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>()
  return { ...actual, Platform: { ...actual.Platform, OS: 'ios' } }
})
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: EffectCallback) => useEffect(effect, [effect]),
  Stack: { SearchBar: () => null },
  SplashScreen: {
    preventAutoHideAsync: vi.fn(async () => {}),
    hideAsync: vi.fn(async () => {}),
  },
}))
vi.mock('../hooks/useReduceMotion', () => ({ useReduceMotion: () => motion.reduced }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  motion.reduced = true
  vi.useRealTimers()
})

describe('LaunchBoundary', () => {
  let search: ReturnType<typeof useSearchLaunchTransition>
  function SearchProbe() {
    search = useSearchLaunchTransition()
    return <Text>native list</Text>
  }
  function RouteProbe({ ready }: { ready: boolean }) {
    const markReady = useLaunchReadySignal()
    useEffect(() => {
      if (ready) markReady()
    }, [markReady, ready])
    return <Text>cached work</Text>
  }

  it('keeps one splash mounted until fonts and a measured route are both ready', async () => {
    const view = render(
      <LaunchBoundary fontsReady={false}>
        <RouteProbe ready={false} />
      </LaunchBoundary>,
    )

    expect(view.getAllByTestId('podium-launch-overlay')).toHaveLength(1)
    view.rerender(
      <LaunchBoundary fontsReady={false}>
        <RouteProbe ready />
      </LaunchBoundary>,
    )
    expect(view.getAllByTestId('podium-launch-overlay')).toHaveLength(1)

    view.rerender(
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
      </LaunchBoundary>,
    )

    await waitFor(() => expect(view.queryByTestId('podium-launch-overlay')).toBeNull())
    expect(view.getByText('cached work')).toBeTruthy()
  })

  it('shows no logo on a normal start, and the loading screen on a long one', async () => {
    vi.useFakeTimers()
    const hide = vi.mocked(SplashScreen.hideAsync)
    hide.mockClear()
    const route = (ready: boolean) => (
      <LaunchBoundary fontsReady>
        <RouteProbe ready={ready} />
      </LaunchBoundary>
    )
    const view = render(route(false))
    act(() => vi.advanceTimersByTime(LAUNCH_LOGO_AFTER_MS - 1))
    expect(view.queryByTestId('boot-splash')).toBeNull()
    expect(hide).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    // The system's launch screen goes too: it would cover the progress.
    expect(view.getByTestId('boot-splash')).toBeTruthy()
    expect(hide).toHaveBeenCalledTimes(1)
    view.rerender(route(true))
    await act(async () => vi.advanceTimersByTime(1))
    expect(view.queryByTestId('boot-splash')).toBeNull()
  })

  it('releases the first Work tap while the native launch fade is still finishing', async () => {
    motion.reduced = false
    const start = vi.fn()
    vi.spyOn(Animated, 'timing').mockReturnValue({ start, stop: vi.fn(), reset: vi.fn() })
    const view = render(
      <LaunchBoundary fontsReady={false}>
        <RouteProbe ready={false} />
      </LaunchBoundary>,
    )
    const overlay = view.getByTestId('podium-launch-overlay')
    expect(getComputedStyle(overlay).pointerEvents).toBe('none')

    view.rerender(
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
      </LaunchBoundary>,
    )
    await waitFor(() => expect(start).toHaveBeenCalled())
    // The UI-thread animation's completion can wait behind JS startup work.
    // Its still-mounted, nearly transparent overlay must not eat the tap.
    expect(view.getByTestId('podium-launch-overlay')).toBe(overlay)
    expect(getComputedStyle(overlay).pointerEvents).toBe('none')
    expect(view.getByText('cached work')).toBeTruthy()
  })

  it('keeps the first native search scroll under the splash until it settles', async () => {
    const view = render(
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
        <SearchProbe />
      </LaunchBoundary>,
    )
    expect(search.canTuck).toBe(true)
    const overlay = view.getByTestId('podium-launch-overlay')
    expect(getComputedStyle(overlay).pointerEvents).toBe('none')
    act(() => search.onReady())
    await waitFor(() => expect(view.queryByTestId('podium-launch-overlay')).toBeNull())
    expect(search.canTuck).toBe(false)
    expect(view.getByText('native list')).toBeTruthy()
  })

  it('leaves a list that arrives after reveal at rest instead of moving a visible target', async () => {
    const route = (showList: boolean) => (
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
        {showList ? <SearchProbe /> : null}
      </LaunchBoundary>
    )
    const view = render(route(false))
    await waitFor(() => expect(view.queryByTestId('podium-launch-overlay')).toBeNull())
    view.rerender(route(true))
    expect(search.canTuck).toBe(false)
    act(() => search.onReady())
    expect(view.queryByTestId('podium-launch-overlay')).toBeNull()
  })

  it('releases reveal after 500ms and revokes native preparation before visible content can move', async () => {
    vi.useFakeTimers()
    const route = (fontsReady: boolean) => (
      <LaunchBoundary fontsReady={fontsReady}>
        <RouteProbe ready />
        <SearchProbe />
      </LaunchBoundary>
    )
    const view = render(route(false))
    act(() => vi.advanceTimersByTime(2_000))
    expect(search.canTuck).toBe(true)
    expect(view.getByTestId('podium-launch-overlay')).toBeTruthy()
    view.rerender(route(true))
    act(() => vi.advanceTimersByTime(LAUNCH_TRANSITION_BUDGET_MS - 1))
    expect(search.canTuck).toBe(true)
    await act(async () => vi.advanceTimersByTime(1))
    expect(search.canTuck).toBe(false)
    expect(view.queryByTestId('podium-launch-overlay')).toBeNull()
    // A late native completion retires the probe without another reveal hold.
    act(() => search.onReady())
    expect(search.canTuck).toBe(false)
  })

  it('does not restart the launch fade when native search attaches after its budget expires', async () => {
    vi.useFakeTimers()
    motion.reduced = false
    const start = vi.fn()
    vi.spyOn(Animated, 'timing').mockReturnValue({ start, stop: vi.fn(), reset: vi.fn() })
    const view = render(
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
        <SearchProbe />
      </LaunchBoundary>,
    )
    await act(async () => vi.advanceTimersByTime(LAUNCH_TRANSITION_BUDGET_MS))
    expect(start).toHaveBeenCalledTimes(1)
    expect(search.canTuck).toBe(false)
    const overlay = view.getByTestId('podium-launch-overlay')
    expect(getComputedStyle(overlay).pointerEvents).toBe('none')
    act(() => search.onReady())
    expect(search.canTuck).toBe(false)
    expect(start).toHaveBeenCalledTimes(1)
    expect(getComputedStyle(overlay).pointerEvents).toBe('none')
  })

  it('lets a native hold win when fonts finish after the route already has a frame', async () => {
    const view = render(
      <LaunchBoundary fontsReady={false}>
        <RouteProbe ready />
      </LaunchBoundary>,
    )
    view.rerender(
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
        <SearchProbe />
      </LaunchBoundary>,
    )
    expect(search.canTuck).toBe(true)
    expect(view.getByTestId('podium-launch-overlay')).toBeTruthy()
    act(() => search.onReady())
    await waitFor(() => expect(view.queryByTestId('podium-launch-overlay')).toBeNull())
  })

  it('releases an unfinished native transition when its tab leaves', async () => {
    const route = (showList: boolean) => (
      <LaunchBoundary fontsReady>
        <RouteProbe ready />
        {showList ? <SearchProbe /> : null}
      </LaunchBoundary>
    )
    const view = render(route(true))
    expect(search.canTuck).toBe(true)
    view.rerender(route(false))
    await waitFor(() => expect(view.queryByTestId('podium-launch-overlay')).toBeNull())
  })
})
