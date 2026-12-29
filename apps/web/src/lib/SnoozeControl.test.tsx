import type { SessionView } from '@podium/client-core/session-values'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SnoozeControl } from './SnoozeControl'

const commands = vi.hoisted(() => ({ snooze: vi.fn(), clearSnooze: vi.fn() }))
vi.mock('@podium/client-core/react', () => ({ useCommands: () => ({ sessions: commands }) }))

const session = { sessionId: 's1' } as unknown as SessionView
beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

it('snoozes until the next message on a mouse press', () => {
  render(<SnoozeControl session={session} />)
  fireEvent.click(screen.getByRole('button', { name: 'Snooze' }), { detail: 1 })
  expect(commands.snooze.mock.calls).toEqual([['s1', null]])
  expect(screen.queryByRole('menu')).toBeNull()
})

it('opens its choices from the keyboard', async () => {
  const user = userEvent.setup()
  render(<SnoozeControl session={session} />)
  await user.tab()
  await user.keyboard('{Enter}')
  await screen.findByRole('menu')
  expect(commands.snooze).not.toHaveBeenCalled()
  await user.click(screen.getByRole('menuitem', { name: '1 hour' }))
  expect(commands.snooze).toHaveBeenCalledExactlyOnceWith('s1', expect.any(String))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
})
