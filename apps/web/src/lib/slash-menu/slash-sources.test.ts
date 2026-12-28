import { describe, expect, it } from 'vitest'
import { readSlashTrigger, type SlashEntry, type SlashSource, slashOptions } from './slash-sources'

const entry = (name: string, description = ''): SlashEntry => ({
  id: name,
  kind: 'skill',
  name,
  description,
  from: 'Your skills',
  insert: `/${name}`,
})
const source = (id: string, ...entries: SlashEntry[]): SlashSource => ({ id, entries })
const labels = (sources: SlashSource[], query: string) =>
  slashOptions(sources, query).options.map((option) => option.label)

describe('readSlashTrigger', () => {
  it('opens at the very start of the box only', () => {
    expect(readSlashTrigger('/', 1)).toEqual({ at: 0, query: '', caret: 1 })
    expect(readSlashTrigger('/kit:sh', 7)).toEqual({ at: 0, query: 'kit:sh', caret: 7 })
    expect(readSlashTrigger('/compact now', 4)).toEqual({ at: 0, query: 'com', caret: 4 })
    for (const text of ['', 'see /compact', ' /compact', 'a\n/compact', '/compact ', '/usr/bin'])
      expect(readSlashTrigger(text, text.length)).toBeNull()
  })
})

describe('slashOptions', () => {
  const session = source(
    'session',
    entry('code-review', 'Finds bugs'),
    entry('preview'),
    entry('kit:review'),
    entry('review'),
    entry('ship', 'Asks for a review'),
  )

  it('ranks the name, then a word in it, then the description', () => {
    expect(labels([session], 'review')).toEqual([
      'review',
      'code-review',
      'kit:review',
      'preview',
      'ship',
    ])
    // A description answers by the start of its words only.
    expect(labels([session], 'bug')).toEqual(['code-review'])
    expect(labels([session], 'ugs')).toEqual([])
  })

  it('takes several sources, in order, with ids that cannot meet', () => {
    const { options } = slashOptions([session, source('prompts', entry('review'))], 'review')
    expect(options.slice(0, 2).map((option) => option.id)).toEqual([
      'session:review',
      'prompts:review',
    ])
  })

  it('offers everything for a bare slash, and says how much it left out', () => {
    expect(labels([session], '')).toHaveLength(5)
    expect(slashOptions([session], '', 2)).toMatchObject({ options: { length: 2 }, more: 3 })
    expect(slashOptions([session], null)).toEqual({ options: [], more: 0 })
  })
})
