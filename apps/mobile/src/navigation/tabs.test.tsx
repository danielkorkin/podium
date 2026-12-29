import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ glass: true }))
vi.mock('../theme/glass', () => ({
  get liquidGlass() {
    return state.glass
  },
}))
vi.mock('../components/NewTaskBar', () => ({
  NewTaskBar: ({ inline }: { inline: boolean }) => (
    <button type="button">{`New task ${inline}`}</button>
  ),
}))
vi.mock('expo-router/unstable-native-tabs', () => {
  const Box = ({ children }: { children: ReactNode }) => <div>{children}</div>
  const Trigger = ({
    children,
    name,
    role,
  }: {
    children: ReactNode
    name: string
    role?: string
  }) => (
    <div role="tab" tabIndex={0} data-route={name} data-native-role={role}>
      {children}
    </div>
  )
  return {
    NativeTabs: Object.assign(Box, {
      Trigger: Object.assign(Trigger, { Icon: () => null, Label: Box }),
      BottomAccessory: Object.assign(Box, { usePlacement: () => 'regular' }),
    }),
  }
})
const { NativeTabsShell } = await import('./NativeTabsShell')
const { MOBILE_TABS } = await import('../lib/navigation')
afterEach(cleanup)

it('shows the tabs in order, with the system search tab last', () => {
  render(<NativeTabsShell />)
  const tabs = screen.getAllByRole('tab')
  expect(tabs.map((tab) => ({ name: tab.dataset.route, title: tab.textContent }))).toEqual(
    MOBILE_TABS.map((tab) => ({ ...tab })),
  )
  expect(tabs.map((tab) => tab.dataset.nativeRole)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    'search',
  ])
})

it('has the New task bar only where iOS can draw it', () => {
  render(<NativeTabsShell />)
  expect(screen.getByRole('button').textContent).toBe('New task false')
  cleanup()
  state.glass = false
  render(<NativeTabsShell />)
  expect(screen.queryByRole('button')).toBeNull()
})
