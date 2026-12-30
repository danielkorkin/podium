// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { type JSX, useMemo, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CardMovesContext, createCardMoves, useCardMotion } from './board-card-motion'

let reduced = false
const moved: [string, string][] = []

beforeEach(() => {
  reduced = false
  moved.length = 0
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  Element.prototype.animate = function (this: Element, frames: { transform?: string }[]) {
    if (frames[0]?.transform) moved.push([this.textContent ?? '', frames[0].transform])
    return {} as Animation
  } as unknown as Element['animate']
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return { left: Number(this.dataset.left ?? 0), top: 0, width: 200 } as DOMRect
  }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Column({ cards, left, list }: { cards: string; left: number; list: string }): JSX.Element {
  const scroll = useRef<HTMLDivElement>(null)
  const ids = useMemo(() => [...cards], [cards])
  const items = ids.map((key, index) => ({ key, index, start: index * 100, size: 90 }))
  useCardMotion({ ids, items, list, scroll })
  return (
    <div ref={scroll} data-left={left}>
      {items.map((item) => (
        <div key={item.key} data-virtual-index={item.index}>
          <p>{item.key}</p>
        </div>
      ))}
    </div>
  )
}
/** Two columns, side by side; a card is a letter. */
const board = (
  moves: ReturnType<typeof createCardMoves>,
  left: string,
  right: string,
  list = 'all',
) => (
  <CardMovesContext value={moves}>
    <Column cards={left} left={0} list={list} />
    <Column cards={right} left={200} list={list} />
  </CardMovesContext>
)

it('brings a card in from its old column, whichever column commits first', () => {
  const moves = createCardMoves()
  const { rerender } = render(board(moves, 'ab', 'c'))
  expect(moved).toEqual([])
  rerender(board(moves, 'b', 'ac'))
  expect(moved).toEqual([
    ['b', 'translate(0px, 100px)'],
    ['a', 'translate(-200px, 0px)'],
    ['c', 'translate(0px, -100px)'],
  ])
  moved.length = 0
  rerender(board(moves, 'ab', 'c'))
  expect(moved).toContainEqual(['a', 'translate(200px, 0px)'])
})

it('settles a dropped card from the hand', () => {
  const moves = createCardMoves()
  const { rerender } = render(board(moves, 'a', ''))
  moves.leave('a', { x: 260, y: 40 })
  rerender(board(moves, '', 'a'))
  expect(moved).toEqual([['a', 'translate(60px, 40px)']])
})

it('shows another list, a refilled column and Reduce Motion at once', () => {
  const moves = createCardMoves()
  const { rerender } = render(board(moves, 'a', 'c'))
  rerender(board(moves, '', 'ac', 'bugs'))
  rerender(board(moves, '', 'acdefg', 'bugs'))
  reduced = true
  rerender(board(moves, 'a', 'cdefg', 'bugs'))
  expect(moved).toEqual([])
})
