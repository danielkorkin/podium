// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FoldSpace } from './FoldSpace'

let resized: () => void
let reduced = false
const animate = vi.fn(() => ({ playState: 'finished', cancel: vi.fn() }))

beforeEach(() => {
  reduced = false
  animate.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe(): void {}
      disconnect(): void {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  Element.prototype.animate = animate as unknown as Element['animate']
  // A layout of our own: a child is as high as it says it is.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.querySelector<HTMLElement>('[data-h]')?.dataset.h ?? 0)
    },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight
})

type Step = [height: number, owner?: string, resizes?: boolean]
const view = ([height, owner = 'one', resizes = false]: Step) => (
  <FoldSpace owner={owner} resizes={resizes}>
    {height > 0 && <p data-h={height}>Merge?</p>}
  </FoldSpace>
)
function heights(first: Step, ...steps: Step[]): unknown[] {
  animate.mockClear()
  const { rerender } = render(view(first))
  resized()
  for (const step of steps) {
    rerender(view(step))
    resized()
  }
  return animate.mock.calls.map((call) =>
    (call as unknown as [{ height: string }[]])[0].map((frame) => frame.height),
  )
}

it('opens and closes the room for what comes and goes, not on first paint', () => {
  expect(heights([80], [0], [80])).toEqual([
    ['80px', '0px'],
    ['0px', '80px'],
  ])
})

it('leaves growing content alone unless it was asked to follow it', () => {
  expect(heights([80], [120])).toEqual([])
  expect(heights([80, 'one', true], [120, 'one', true])).toEqual([['80px', '120px']])
})

it('does not move for another owner or with Reduce Motion on', () => {
  expect(heights([80], [0, 'two'])).toEqual([])
  reduced = true
  expect(heights([80], [0])).toEqual([])
})
