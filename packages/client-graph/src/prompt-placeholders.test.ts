import { describe, expect, it } from 'vitest'
import { nextPlaceholder, placeholderNames, placeholdersIn } from './prompt-placeholders'

const TEXT = 'Review {{file name}} for {{concern}}, then {{file name}}.'
const at = (index: number) => ({ start: index, end: index })
const read = (range: { start: number; end: number } | null) =>
  range && TEXT.slice(range.start, range.end)

describe('named places in a saved prompt', () => {
  it('finds them in order, and each name once', () => {
    expect(placeholdersIn(TEXT).map(read)).toEqual([
      '{{file name}}',
      '{{concern}}',
      '{{file name}}',
    ])
    expect(placeholderNames(TEXT)).toEqual(['file name', 'concern'])
    expect(placeholderNames('{{ branch }} {{naïve}} {{x}}')).toEqual(['branch', 'naïve', 'x'])
  })
  it('leaves other braces alone', () => {
    expect(placeholdersIn('{{}} {{ }} {x} {{a.b}} {{#if x}} {{a\nb}} { {x} }')).toEqual([])
  })
  it('steps forward from a caret and from a selected place, and stops at the last', () => {
    const [first, second, third] = placeholdersIn(TEXT)
    expect(nextPlaceholder(TEXT, at(0))).toEqual(first)
    expect(nextPlaceholder(TEXT, at(first!.start))).toEqual(first)
    expect(nextPlaceholder(TEXT, first!)).toEqual(second)
    expect(nextPlaceholder(TEXT, third!)).toBeNull()
  })
  it('steps back, and stops at the first', () => {
    const [first, second] = placeholdersIn(TEXT)
    expect(nextPlaceholder(TEXT, second!, true)).toEqual(first)
    expect(nextPlaceholder(TEXT, first!, true)).toBeNull()
  })
})
