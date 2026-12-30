/**
 * The installed iPhone web app draws under the status bar and has no browser
 * chrome, and `expo-symbols` draws nothing there for a bare SF Symbol name
 * (POD-30). These hold the parts of that a DOM test can see.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 62, right: 0, bottom: 34, left: 0 }),
}))
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  impactAsync: vi.fn(),
}))
vi.mock('./BottomSheet', () => ({ BottomSheet: () => null }))
vi.mock('./Glass', async () => {
  const { View } = await import('react-native')
  return { Glass: (props: object) => <View {...props} /> }
})
const drawn = vi.hoisted(() => [] as unknown[])
vi.mock('./Icon', () => ({
  Icon: ({ as }: { as: unknown }) => {
    drawn.push(as)
    return null
  },
}))

const { ComposeSheetHeader } = await import('./compose/ComposeSheetHeader')
const { FormSheetHeader } = await import('./compose/FormSheetHeader')
const { PressableScale } = await import('./PressableScale')

afterEach(() => {
  cleanup()
  drawn.length = 0
})

it('keeps the New Task header below the status bar, with icons the web can draw', () => {
  render(
    <ComposeSheetHeader
      hasPrompt
      busy={false}
      canStart
      canSave
      onCancel={() => {}}
      onStart={() => {}}
      onSave={() => {}}
      topInset={62}
    />,
  )
  expect(getComputedStyle(screen.getByTestId('compose-header')).paddingTop).toBe('68px')
  // Start is at the foot of the sheet (ComposeActions).
  expect(drawn).toEqual([expect.objectContaining({ web: 'close' })])
})

it('keeps the Start Agent header below the status bar', () => {
  render(
    <FormSheetHeader
      title="Start Agent"
      confirmLabel="Start"
      canConfirm
      busy={false}
      onCancel={() => {}}
      onConfirm={() => {}}
    />,
  )
  expect(getComputedStyle(screen.getByTestId('form-sheet-header')).paddingTop).toBe('62px')
})

it('grows a small button by its hitSlop on the web, and not while disabled', () => {
  const onPress = vi.fn()
  const { rerender } = render(
    <PressableScale accessibilityLabel="Back" hitSlop={8} onPress={onPress} />,
  )
  const slop = screen.getByTestId('touch-slop')
  expect(getComputedStyle(slop).top).toBe('-8px')
  slop.click()
  expect(onPress).toHaveBeenCalledOnce()
  rerender(<PressableScale accessibilityLabel="Back" hitSlop={8} disabled onPress={onPress} />)
  expect(screen.queryByTestId('touch-slop')).toBeNull()
})
