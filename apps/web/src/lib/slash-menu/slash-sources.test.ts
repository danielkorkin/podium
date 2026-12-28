import { describe, expect, it } from 'vitest'
import {
  readSlashTrigger,
  type SlashEntry,
  type SlashSource,
  slashOptions,
  sourcesAt,
} from './slash-sources'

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
  it('opens at the start of the box or of a word', () => {
    expect(readSlashTrigger('/', 1)).toEqual({ at: 0, query: '', caret: 1 })
    expect(readSlashTrigger('/kit:sh', 7)).toEqual({ at: 0, query: 'kit:sh', caret: 7 })
    expect(readSlashTrigger('/compact now', 4)).toEqual({ at: 0, query: 'com', caret: 4 })
    expect(readSlashTrigger('see /re that', 7)).toEqual({ at: 4, query: 're', caret: 7 })
    expect(readSlashTrigger('a\n/re', 5)).toEqual({ at: 2, query: 're', caret: 5 })
    for (const text of ['', 'and/or', '/compact ', '/usr/bin', 'https://x'])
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

  it('keeps each source together, in order, and lists the same name of both', () => {
    const prompts = { ...source('prompts', entry('old review'), entry('review')), title: 'Saved' }
    const { options } = slashOptions([session, prompts], 'review')
    expect(options.map((option) => option.id)).toEqual([
      'session:review',
      'session:code-review',
      'session:kit:review',
      'session:preview',
      'session:ship',
      'prompts:review',
      'prompts:old review',
    ])
    expect(options.map((option) => option.group)).toEqual([
      ...Array(5).fill(undefined),
      'Saved',
      'Saved',
    ])
    // A long source hides no other.
    expect(slashOptions([session, prompts], '', 1)).toMatchObject({
      options: [{ id: 'session:code-review' }, { id: 'prompts:old review' }],
      more: 5,
    })
  })

  it('offers only plain text in the middle of a message', () => {
    const prompts: SlashSource = { ...source('prompts', entry('review')), anywhere: true }
    expect(sourcesAt([session, prompts], 0)).toEqual([session, prompts])
    expect(sourcesAt([session, prompts], 4)).toEqual([prompts])
  })

  it('offers everything for a bare slash, and says how much it left out', () => {
    expect(labels([session], '')).toHaveLength(5)
    expect(slashOptions([session], '', 2)).toMatchObject({ options: { length: 2 }, more: 3 })
    expect(slashOptions([session], null)).toEqual({ options: [], more: 0 })
  })
})
