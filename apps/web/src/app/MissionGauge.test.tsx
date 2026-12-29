// @vitest-environment happy-dom
import type { DeckProgress, FullDeck } from '@podium/client-graph/mission-full-deck'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { MissionGauge } from './MissionGauge'

afterEach(cleanup)
const none = { total: 0, done: 0, working: 0, 'needs-you': 0, failed: 0, blocked: 0, 'to-do': 0 }
const deck = (progress: Partial<DeckProgress>, needs = 0) =>
  ({
    progress: { ...none, ...progress },
    needsYouCount: needs,
    computing: false,
  }) as FullDeck

it('draws one bar with a part per kind of task, and the counts under it', () => {
  render(
    <MissionGauge
      full={deck(
        { total: 8, done: 2, working: 1, 'needs-you': 1, failed: 1, blocked: 2, 'to-do': 1 },
        2,
      )}
    />,
  )
  const bands = screen.getAllByTestId('mission-gauge-band')
  expect(bands.map((b) => [b.getAttribute('data-s'), b.style.flexGrow])).toEqual([
    ['done', '2'],
    ['working', '1'],
    ['failed', '1'],
    ['needs-you', '1'],
    ['blocked', '2'],
    ['to-do', '1'],
  ])
  expect(screen.getByTestId('mission-gauge-counts').textContent).toBe(
    '2 done1 working2 need you2 blocked1 to do',
  )
  // The bell counts agents, so the sentence says these are tasks.
  expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
    '2 of 8 tasks done, 1 working, 2 tasks need you, 2 blocked, 1 to do',
  )
})

it('keeps the total gold, and red for the failed part of the bar', () => {
  const view = render(<MissionGauge full={deck({ total: 2, 'needs-you': 1, 'to-do': 1 }, 1)} />)
  const needs = () => screen.getByText('1 needs you').getAttribute('data-s')
  expect(needs()).toBe('needs-you')
  view.rerender(<MissionGauge full={deck({ total: 2, failed: 1, 'to-do': 1 }, 1)} />)
  expect(needs()).toBe('needs-you')
  expect(screen.getAllByTestId('mission-gauge-band')[0]?.getAttribute('data-s')).toBe('failed')
})

it('leaves empty parts out of the bar and the counts', () => {
  render(<MissionGauge full={deck({ total: 3, done: 3 })} />)
  expect(screen.getAllByTestId('mission-gauge-band')).toHaveLength(1)
  expect(screen.getByTestId('mission-gauge-counts').textContent).toBe('3 done')
  expect(screen.getByRole('img').getAttribute('aria-label')).toBe('3 of 3 tasks done')
})
