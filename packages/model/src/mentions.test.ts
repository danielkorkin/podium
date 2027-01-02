import { describe, expect, it } from 'vitest'
import { promptTitle } from './entities/issue-vocabulary'
import {
  findPromptMentions,
  type Mention,
  mentionHref,
  mentionText,
  parseMentionHref,
  withoutMentionLinks,
} from './mentions'

const MENTIONS: Mention[] = [
  { kind: 'model', agent: 'claude-code', model: 'claude-opus-5-5', effort: 'high' },
  { kind: 'model', agent: 'opencode', model: 'vendor/some model (beta)' },
  { kind: 'agent', agent: 'codex' },
  { kind: 'effort', effort: 'xhigh' },
  { kind: 'priority', priority: 0 },
  { kind: 'branch', branch: "fix/it's (1)-ü" },
]

describe('mentions', () => {
  it.each(MENTIONS)('reads back what it wrote: %o', (mention) => {
    expect(parseMentionHref(mentionHref(mention))).toEqual(mention)
    const text = `use ${mentionText('A name', mention)}, then stop`
    expect(findPromptMentions(text)).toEqual([
      {
        start: 4,
        end: text.length - ', then stop'.length,
        label: 'A name',
        mention,
      },
    ])
    expect(withoutMentionLinks(text)).toBe('use A name, then stop')
  })

  it.each([
    'https://example.com',
    'mention:',
    'mention:model/claude-code',
    'mention:model/a/b/c/d',
    'mention:priority/5',
    'mention:priority/-1',
    'mention:agent/',
    'mention:agent/a/b',
    'mention:other/x',
    'mention:branch/%E0%A4%A',
  ])('takes %s for no mention', (href) => {
    expect(parseMentionHref(href)).toBeNull()
    const text = `see [this](${href})`
    expect(findPromptMentions(text)).toEqual([])
    expect(withoutMentionLinks(text)).toBe(text)
  })

  it('keeps a label from ending its own link', () => {
    const text = mentionText('a] (b)\n[c', { kind: 'branch', branch: 'x' })
    expect(findPromptMentions(text)).toMatchObject([{ start: 0, end: text.length }])
  })

  it('titles a task by what its prompt reads as', () => {
    const model = mentionText('Opus 5.5 · high', MENTIONS[0]!)
    expect(promptTitle(`\nAudit with ${model}\nand more`)).toBe('Audit with Opus 5.5 · high')
  })
})
