import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { followApp } from './hold-lifecycle'
import { UndoHold } from './undo-hold'

const send = vi.fn(async () => {})

function phone(connected = true) {
  const handlers = new Set<(state: string) => void>()
  const app = {
    currentState: 'active',
    addEventListener: (_type: 'change', handler: (state: string) => void) => {
      handlers.add(handler)
      return { remove: () => handlers.delete(handler) }
    },
  }
  let ids = 0
  const hold = new UndoHold({
    owner: 'server:member',
    read: () => null,
    write: () => {},
    newId: () => `eff_${++ids}`,
    online: connected,
  })
  hold.register('answer', { final: false, stillOpen: () => true, send })
  const time = vi.fn((work: () => Promise<unknown>) => work())
  const link = followApp(hold, app, time, connected)
  const go = (state: string) => {
    app.currentState = state
    for (const handler of [...handlers]) handler(state)
  }
  return { hold, link, time, go }
}
const answer = { kind: 'answer', subject: 'q1', payload: {}, message: 'Answer: Keep the edit' }

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  send.mockClear()
})

it('sends at once when the app is left, although the app closed its own connection first', async () => {
  const { hold, link, time, go } = phone()
  hold.hold(answer)
  go('inactive')
  link.connected(false)
  go('background')
  await vi.advanceTimersByTimeAsync(0)
  expect(time).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledTimes(1)
  go('active')
  link.connected(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(send).toHaveBeenCalledTimes(1)
})

it('keeps it when the phone was already offline, and sends once when it is back', async () => {
  const { hold, link, go } = phone()
  link.connected(false)
  hold.hold(answer)
  go('inactive')
  go('background')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(send).not.toHaveBeenCalled()
  go('active')
  link.connected(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(send).toHaveBeenCalledTimes(1)
})

it('notices on return that the connection really is gone', async () => {
  const { hold, link, go } = phone()
  go('inactive')
  link.connected(false)
  go('active')
  hold.hold(answer)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(send).not.toHaveBeenCalled()
})

it('lets the hold run on when Control Center covers the app', async () => {
  const { hold, go } = phone()
  hold.hold(answer)
  go('inactive')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(send).not.toHaveBeenCalled()
  go('active')
  await vi.advanceTimersByTimeAsync(6_000)
  expect(send).toHaveBeenCalledTimes(1)
})
