import type { MobxPool } from '@podium/client-graph'
import { expect, it, vi } from 'vitest'
import { tipsHeld } from './TipHost'

const list = vi.hoisted(() => ({ loading: false, count: 0 }))
vi.mock('@podium/client-graph/worklist/sidebar', () => ({ sidebarView: () => list }))
vi.mock('@podium/client-graph/worklist/needs-you', () => ({ needsYou: () => list }))

it.each([
  { loading: true, count: 0, held: true, why: 'the first download has not said yet' },
  { loading: false, count: 1, held: true, why: 'something needs the person' },
  { loading: false, count: 0, held: false, why: 'nothing waits' },
])('held is $held when $why', ({ loading, count, held }) => {
  Object.assign(list, { loading, count })
  expect(tipsHeld({} as MobxPool)).toBe(held)
})
