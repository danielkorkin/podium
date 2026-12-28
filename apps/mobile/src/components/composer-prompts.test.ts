import { describe, expect, it } from 'vitest'
import { insertPrompt, placeNamed } from './composer-prompts'

const at = (index: number) => ({ start: index, end: index })
/** The text with what is selected in brackets. */
const show = ({ text, select }: ReturnType<typeof insertPrompt>) =>
  `${text.slice(0, select.start)}[${text.slice(select.start, select.end)}]${text.slice(select.end)}`

describe('putting a saved prompt in the field', () => {
  it('selects the first place, or stands after the text', () => {
    expect(show(insertPrompt('', null, 'Check {{file}} for {{bug}}'))).toBe(
      'Check [{{file}}] for {{bug}}',
    )
    expect(show(insertPrompt('', null, 'Run it.'))).toBe('Run it.[]')
  })
  it('goes in at the cursor, never glued to a word, and replaces nothing', () => {
    expect(show(insertPrompt('First then stop', at(5), 'run {{x}}'))).toBe(
      'First run [{{x}}] then stop',
    )
    expect(show(insertPrompt('First then', at(6), 'run'))).toBe('First run[] then')
    expect(show(insertPrompt('First', null, 'run'))).toBe('First run[]')
    expect(show(insertPrompt('keep me', { start: 0, end: 4 }, 'run'))).toBe('keep run[] me')
  })
  it('takes the end when the cursor it remembers is past a shorter text', () => {
    expect(show(insertPrompt('ab', at(40), 'run'))).toBe('ab run[]')
  })
})

it('a tapped name goes to its next place, then round to its first', () => {
  const text = '{{a}} {{b}} {{a}}'
  expect(placeNamed(text, 'a', null)).toEqual({ start: 0, end: 5 })
  expect(placeNamed(text, 'a', { start: 0, end: 5 })).toEqual({ start: 12, end: 17 })
  expect(placeNamed(text, 'a', { start: 12, end: 17 })).toEqual({ start: 0, end: 5 })
  expect(placeNamed(text, 'c', null)).toBeNull()
})
