import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { FirstFlightsBadge } from './FirstFlightsBadge'
import { MemoryTipLog } from './memory-tip-log'
import { TipContext } from './tip-context'
import { TipEngine } from './tip-engine'

afterEach(cleanup)

it('offers a moment only when its first anchor is on screen and it has happened', async () => {
  const log = new MemoryTipLog()
  log.record('first-send', 'finished')
  log.record('team-forms', 'finished')
  const engine = new TipEngine(log, (name) => name === 'on-screen')
  const card = (anchor: string) => ({ anchor, title: 'A tip', body: 'A pointer.' })
  engine.register('first-send', () => ({ active: false, cards: [card('on-screen')] }))
  // Registered, but its coordinator card is not on this view.
  engine.register('team-forms', () => ({ active: false, cards: [card('off-screen')] }))
  engine.register('first-offer', () => ({ active: true, cards: [card('on-screen')] }))
  engine.register('first-prompt', () => ({ active: false, cards: [card('on-screen')] }))
  render(
    <TipContext.Provider value={engine}>
      <FirstFlightsBadge />
    </TipContext.Provider>,
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /First flights/ }))
  })
  const row = (title: string) => screen.getByText(title).parentElement as HTMLElement
  const button = (title: string) => row(title).querySelector('button') as HTMLButtonElement
  expect(button('Your list and flight deck').textContent).toBe('Replay')
  expect(button('Working with a team')).toBeNull()
  expect(row('Working with a team').textContent).toContain('Return to this moment to replay')
  // Not seen yet: offered once it has happened, so a held-back tip can still be read.
  expect(button('Your next move').textContent).toBe('Show')
  expect(button('Your first prompt')).toBeNull()
})
