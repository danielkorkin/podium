import { describe, expect, it } from 'vitest'
import { workColumns, workColumnsMin } from './work-columns'

const both = { deck: true, deckOpen: true, dock: true }
const deck = { deck: true, deckOpen: true, dock: false }

describe('work columns', () => {
  it('folds the deck, not the pane, when a side panel leaves no room for it', () => {
    expect(workColumns(1600, both)).toEqual({ deckFits: true, sidebarAway: false })
    expect(workColumns(1440, both)).toEqual({ deckFits: false, sidebarAway: false })
    expect(workColumns(1440, deck).deckFits).toBe(true)
    expect(workColumns(1100, deck).deckFits).toBe(false)
  })

  it('holds the agent pane at 480 with every column at its floor, down to 1100', () => {
    for (let width = 1100; width <= 1700; width++)
      for (const open of [both, deck]) {
        const now = workColumns(width, open)
        expect(now.sidebarAway).toBe(false)
        const deckWidth = now.deckFits ? 300 : 44
        const beside = 46 + 224 + deckWidth + (open.dock ? 280 : 0) + 26
        expect(width - beside).toBeGreaterThanOrEqual(480)
      }
  })

  it('takes the work list away only under 1100 with a side panel open', () => {
    expect(workColumns(1099, both).sidebarAway).toBe(true)
    expect(workColumns(1000, deck).sidebarAway).toBe(false)
    // The smallest desktop window still holds the pane and the panel.
    expect(900 - 46 - 44 - 280 - 26).toBeGreaterThanOrEqual(480)
  })

  it('asks the row for the floors of what is open', () => {
    expect(workColumnsMin(both, { deckFits: false, sidebarAway: false })).toBe(
      'min(830px, 100vw - 270px)',
    )
    expect(workColumnsMin(deck, { deckFits: true, sidebarAway: false })).toBe(
      'min(806px, 100vw - 270px)',
    )
  })
})
