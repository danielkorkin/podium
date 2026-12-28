import { asMachineId } from '@podium/model'
import { checkoutTopicId, type PreviewPort, topicKey } from '@podium/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PreviewPortFinder } from '../preview-ports/finder'
import { registerPortsWatch } from './ports-watch'
import { TopicWatchRegistry } from './watch-registry'

const SELF = asMachineId('self')
const KEY = topicKey('checkout.ports', checkoutTopicId(SELF, '/work'))
const port = (number: number): PreviewPort => ({
  port: number,
  source: 'session',
  addresses: ['127.0.0.1'],
  process: 'node',
})

function fixture(supported = true) {
  const watches = new TopicWatchRegistry()
  const find = vi.fn<PreviewPortFinder['find']>(async () => [port(3000)])
  const send = vi.fn()
  const onError = vi.fn()
  const finder: PreviewPortFinder = { supported, find, refused: vi.fn(), check: vi.fn() }
  registerPortsWatch({ machineId: SELF, watches, finder, send, onError })
  return { watches, find, onError, sent: () => send.mock.calls.map(([frame]) => frame.payload) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('reads ports only while watched, every 3 s, and publishes only a change', async () => {
  const f = fixture()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(f.find).not.toHaveBeenCalled()
  f.watches.apply(KEY, true)
  await vi.advanceTimersByTimeAsync(6_000)
  expect(f.find.mock.calls).toEqual([['/work'], ['/work'], ['/work']])
  expect(f.sent()).toEqual([{ state: 'ready', ports: [port(3000)] }])
  f.find.mockResolvedValue([])
  await vi.advanceTimersByTimeAsync(3_000)
  expect(f.sent().at(-1)).toEqual({ state: 'ready', ports: [] })
  f.watches.apply(KEY, false)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(f.find).toHaveBeenCalledTimes(4)
  expect(vi.getTimerCount()).toBe(0)
})

it('drops a reading that ends after the last viewer left, and never overlaps two', async () => {
  const f = fixture()
  let finish: (ports: PreviewPort[]) => void = () => {}
  f.find.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
  f.watches.apply(KEY, true)
  await vi.advanceTimersByTimeAsync(12_000)
  expect(f.find).toHaveBeenCalledTimes(1)
  f.watches.apply(KEY, false)
  finish([port(3000)])
  await vi.advanceTimersByTimeAsync(0)
  expect(f.sent()).toEqual([])
})

it('keeps the list over one failed reading, says so after two, and recovers', async () => {
  const f = fixture()
  f.watches.apply(KEY, true)
  await vi.advanceTimersByTimeAsync(0)
  f.find.mockRejectedValue(new Error('lsof timed out'))
  await vi.advanceTimersByTimeAsync(3_000)
  expect(f.sent()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(6_000)
  expect(f.sent().slice(1)).toEqual([{ state: 'unavailable', reason: 'failed' }])
  expect(f.onError).toHaveBeenCalledTimes(1)
  f.find.mockResolvedValue([port(3000)])
  await vi.advanceTimersByTimeAsync(3_000)
  expect(f.sent().at(-1)).toEqual({ state: 'ready', ports: [port(3000)] })
})

it('answers at once on a system it cannot read, and ignores another machine', async () => {
  const f = fixture(false)
  f.watches.apply(topicKey('checkout.ports', checkoutTopicId(asMachineId('other'), '/work')), true)
  expect(f.sent()).toEqual([])
  f.watches.apply(KEY, true)
  expect(f.sent()).toEqual([{ state: 'unavailable', reason: 'unsupported-system' }])
  expect(vi.getTimerCount()).toBe(0)
})
