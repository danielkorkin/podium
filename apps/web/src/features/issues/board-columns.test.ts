import { asIssueId } from '@podium/model/browser'
import { describe, expect, it } from 'vitest'
import {
  boardIsEmpty,
  type ColumnCounts,
  foldedColumns,
  isSearchingBoard,
  openColumnIds,
} from './board-columns'
import { DEFAULT_DISPLAY, readIssuesDisplay, writeIssuesDisplay } from './issues-display'

const counts = (over: Partial<ColumnCounts> = {}): ColumnCounts => ({
  proposed: 0,
  backlog: 0,
  planning: 0,
  in_progress: 0,
  review: 0,
  done: 0,
  ...over,
})
const folded = (...args: Parameters<typeof foldedColumns>) => [...foldedColumns(...args)]

describe('foldedColumns', () => {
  it('keeps the moving work open and folds what waits', () => {
    const all = counts({
      proposed: 1,
      backlog: 5,
      planning: 2,
      in_progress: 3,
      review: 1,
      done: 9,
    })
    expect(folded(all, {}, false)).toEqual(['proposed', 'backlog', 'done'])
  })

  it('keeps Backlog open beside the moving work when the board has room', () => {
    const all = counts({ backlog: 5, planning: 2, in_progress: 3, review: 1, done: 9 })
    // Four columns and two strips.
    expect(folded(all, {}, false, 1120)).toEqual(['proposed', 'done'])
    expect(folded(all, {}, false, 1119)).toEqual(['proposed', 'backlog', 'done'])
    // A column opened by hand takes the room, and a choice about Backlog still wins.
    expect(folded(all, { done: 'open' }, false, 1120)).toEqual(['proposed', 'backlog'])
    expect(folded(all, { backlog: 'folded' }, false, 1600)).toContain('backlog')
  })

  it('folds an empty active column', () => {
    expect(folded(counts({ planning: 2, backlog: 1 }), {}, false)).not.toContain('planning')
    expect(folded(counts({ planning: 2, backlog: 1 }), {}, false)).toContain('review')
  })

  it('opens the waiting columns when nothing is moving', () => {
    expect(folded(counts({ backlog: 5, done: 2 }), {}, false)).toEqual([
      'proposed',
      'planning',
      'in_progress',
      'review',
    ])
  })

  it('never takes a column that is loading or unavailable for an empty one', () => {
    const waiting = counts({ planning: 'loading', in_progress: 'unavailable' })
    expect(folded(waiting, {}, false)).toEqual(['proposed', 'backlog', 'review', 'done'])
    expect(boardIsEmpty(waiting)).toBe(false)
    expect(boardIsEmpty(counts())).toBe(true)
  })

  it('follows the person, even into an empty column', () => {
    const choices = { backlog: 'open', planning: 'folded', review: 'open' } as const
    const result = folded(counts({ backlog: 5, planning: 2, in_progress: 1 }), choices, false)
    expect(result).toEqual(['proposed', 'planning', 'done'])
  })

  it('opens every column with a match while searching, whatever was chosen', () => {
    const result = folded(counts({ backlog: 1, done: 3 }), { done: 'folded', review: 'open' }, true)
    expect(result).toEqual(['proposed', 'planning', 'in_progress', 'review'])
  })
})

it('counts a search or a facet as searching, and a project as scope', () => {
  expect(isSearchingBoard({ text: 'cart' })).toBe(true)
  expect(isSearchingBoard({ text: '  ' })).toBe(false)
  expect(isSearchingBoard({ priority: 0 })).toBe(true)
  expect(isSearchingBoard({ projectPaths: ['/src/alpha'] })).toBe(false)
})

it('leaves folded columns out of keyboard movement', () => {
  const [a, b] = [asIssueId('a'), asIssueId('b')]
  expect(
    openColumnIds(
      [
        { stage: 'backlog', ids: [a] },
        { stage: 'review', ids: [b] },
      ],
      new Set(['backlog'] as const),
    ),
  ).toEqual([[], [b]])
})

it('keeps the chosen columns with the other display options', () => {
  const saved = writeIssuesDisplay({ ...DEFAULT_DISPLAY, columns: { backlog: 'open' } })
  expect(readIssuesDisplay(saved).columns).toEqual({ backlog: 'open' })
  // A hand-edited or future value is dropped, not trusted.
  expect(readIssuesDisplay('{"columns":{"backlog":"wide","nope":"open"}}').columns).toEqual({})
})
