import { expect, it, vi } from 'vitest'
import { createPlaceKeeper, placeOf } from './kept-place'

const at = (tab: string, inner?: object) => ({
  key: 'root-1',
  stale: false,
  index: 0,
  routeNames: ['(tabs)'],
  routes: [
    {
      key: 'tabs-1',
      name: '(tabs)',
      state: {
        key: 'x',
        index: 1,
        routes: [
          { key: 'a', name: 'work' },
          { key: 'b', name: tab },
        ],
      },
    },
    ...(inner ? [inner] : []),
  ],
})

function phone(state: unknown, ready = true) {
  let current = state
  let isReady = ready
  const handlers = new Set<() => void>()
  return {
    resetRoot: vi.fn(),
    isReady: () => isReady,
    getRootState: () => current,
    addListener: (_type: 'state', handler: () => void) => {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
    go: (next: unknown) => {
      current = next
      isReady = true
      for (const handler of [...handlers]) handler()
    },
  }
}

it('puts back the tab and the open task when the app connects', () => {
  const keeper = createPlaceKeeper()
  const saved = phone(at('work'))
  const leave = keeper.mounted(saved, 'server:member', false)
  saved.go(at('usage', { key: 's', name: 'session/[id]', params: { id: 's1' } }))
  leave()
  // What the old navigator does while it goes is not the person's place.
  saved.go(at('work'))
  const connected = phone(at('work'))
  keeper.mounted(connected, 'server:member', true)
  expect(connected.resetRoot).toHaveBeenCalledExactlyOnceWith({
    index: 0,
    routes: [
      { name: '(tabs)', state: { index: 1, routes: [{ name: 'work' }, { name: 'usage' }] } },
      { name: 'session/[id]', params: { id: 's1' } },
    ],
  })
})

it('waits for the new navigator when it is not there yet', () => {
  const keeper = createPlaceKeeper()
  keeper.mounted(phone(at('usage')), 'server:member', false)()
  const connected = phone(undefined, false)
  keeper.mounted(connected, 'server:member', true)
  expect(connected.resetRoot).not.toHaveBeenCalled()
  connected.go(at('work'))
  connected.go(at('usage'))
  expect(connected.resetRoot).toHaveBeenCalledTimes(1)
})

it('never opens one member’s place for another, and uses it once', () => {
  const keeper = createPlaceKeeper()
  keeper.mounted(phone(at('usage')), 'server:member-1', false)()
  const other = phone(at('work'))
  keeper.mounted(other, 'server:member-2', true)
  const again = phone(at('work'))
  keeper.mounted(again, 'server:member-1', true)
  expect(other.resetRoot).not.toHaveBeenCalled()
  expect(again.resetRoot).not.toHaveBeenCalled()
})

it('has no place without screens', () => {
  expect(placeOf(undefined)).toBeNull()
  expect(placeOf({ routes: [] })).toBeNull()
})
