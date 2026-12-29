// @vitest-environment happy-dom
import { hostKeepAwakeView } from '@podium/client-core/values'
import type { HostKeepAwakeWire } from '@podium/model'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

const world = vi.hoisted(() => ({
  permitted: true,
  save: vi.fn(async (_values: Record<string, unknown>) => {}),
  setView: vi.fn(),
  setSettingsTab: vi.fn(),
}))
const actions = vi.hoisted(() => ({
  trpc: {
    settings: {
      viewer: {
        query: async () => ({
          permitted: { 'records.instancePreferences.edit': world.permitted },
        }),
      },
    },
  },
  setView: world.setView,
  setSettingsTab: world.setSettingsTab,
}))
vi.mock('@/app/header-data', () => ({
  useHeaderActions: () => actions,
  usePoolKeepAwakeEnabled: () => false,
}))
vi.mock('@podium/client-core/react', async (original) => ({
  ...(await original<object>()),
  useCommands: () => ({ preferences: { setInstancePreferences: world.save } }),
}))

import { KeepAwakeControl } from './KeepAwakeControl'

const show = (keepAwake: HostKeepAwakeWire) =>
  render(<KeepAwakeControl view={hostKeepAwakeView({ hostname: 'mac', keepAwake })!} />)
const NAME = 'Keep Macs awake while agents work'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  world.permitted = true
})

test('the switch changes only the workspace setting, and a refusal is shown', async () => {
  show({ state: 'off' })
  fireEvent.click(await screen.findByRole('switch', { name: NAME }))
  expect(world.save).toHaveBeenCalledExactlyOnceWith({ 'keepAwake.enabled': true })
  world.save.mockRejectedValueOnce(new Error('refused'))
  fireEvent.click(screen.getByRole('switch', { name: NAME }))
  expect((await screen.findByRole('alert')).textContent).toBe('Not saved: refused')
})

test('it says why a Mac may sleep under a working agent, and opens the limits', async () => {
  show({ state: 'blocked', blockedBy: 'on-battery' })
  expect(screen.getByRole('status').textContent).toBe(
    'This Mac can sleep while agents work: it is on battery.',
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Sleep settings' }))
  expect(world.setSettingsTab).toHaveBeenCalledWith('machines')
  expect(world.setView).toHaveBeenCalledWith('settings')
})

test('a member who may not change it sees the state without the switch', async () => {
  world.permitted = false
  show({ state: 'awake' })
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Staying awake'))
  expect(screen.queryByRole('switch')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})
