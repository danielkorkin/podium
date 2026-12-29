// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const my = vi.hoisted(() => ({ away: false, setPreferences: vi.fn(async () => {}) }))
vi.mock('@/lib/my-preferences', () => ({ useMyAwayMode: () => my.away }))
vi.mock('@podium/client-core/react', () => ({
  useCommands: () => ({ preferences: { setPreferences: my.setPreferences } }),
}))

import { AwayStatusItem } from './AwayStatusItem'

afterEach(cleanup)

it('shows nothing while I am here, and ends away mode with one press when I am back', () => {
  const { container, rerender } = render(<AwayStatusItem />)
  expect(container.innerHTML).toBe('')
  my.away = true
  rerender(<AwayStatusItem />)
  fireEvent.click(screen.getByRole('button', { name: /I’m back/ }))
  expect(my.setPreferences).toHaveBeenCalledWith({ 'away.enabled': false })
})
