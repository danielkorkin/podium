import { describe, expect, it } from 'vitest'
import {
  addRule,
  compareRules,
  fileWithRule,
  fixRules,
  learnedRuleEdit,
  markdownOf,
  markdownSections,
  type RulesChoice,
  type RulesFile,
  type RulesReader,
} from './project-rules'

const reader = (
  harness: string,
  reads: string[][],
  more: Partial<RulesReader> = {},
): RulesReader => ({ harness, installed: true, reads, imports: false, apart: [], ...more })
const importer = reader(
  'one',
  [['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'], ['AGENTS.md']],
  {
    imports: true,
    apart: ['CLAUDE.local.md'],
  },
)
const first = reader('two', [['AGENTS.md']])
const all = reader('three', [['AGENTS.md', 'GEMINI.md']])
const READERS = [importer, first, all]

const RULES = '# Project\n\nWhat this is.\n\n## Testing\n\n- Run `bun test`.\n\n## Style\n\nTabs.\n'
const files = (record: Record<string, string | Partial<RulesFile>>): RulesFile[] =>
  Object.entries(record).map(([name, file]) =>
    typeof file === 'string' ? { name, text: file } : { name, ...file },
  )
const compare = (record: Parameters<typeof files>[0], readers = READERS) =>
  compareRules(files(record), readers)
const stateOf = (record: Parameters<typeof files>[0], name: string) =>
  compare(record).files.find((file) => file.name === name)
const titles = (sections: readonly { title: string }[] = []) => sections.map((s) => s.title)
/** The files after the fix. */
function fixed(
  record: Record<string, string>,
  name: string,
  choices: Record<string, RulesChoice> = {},
): Record<string, string> {
  const state = stateOf(record, name)
  const byKey = new Map(
    [...(state?.differs ?? []), ...(state?.own ?? [])].flatMap(({ key, title }) =>
      choices[title] ? [[key, choices[title]] as const] : [],
    ),
  )
  const edits = fixRules(files(record), READERS, name, byKey)
  if (!edits) throw new Error('no fix')
  return { ...record, ...Object.fromEntries(edits.map((edit) => [edit.name, edit.after])) }
}

describe('markdownSections', () => {
  it.each([
    RULES,
    '',
    'plain\n',
    '\n\n# A\ntext\n',
    '## A\n# B\n## A\n',
    'intro\n# Title\n```sh\n# not a heading\n```\n## A\n',
  ])('puts the parts together to the same file: %j', (text) => {
    expect(markdownOf(markdownSections(text))).toBe(text)
  })

  it('keeps sections of one heading apart', () => {
    const sections = markdownSections('## Use\na\n## Use\nb\n')
    expect(titles(sections)).toEqual(['Introduction', 'Use', 'Use (2)'])
    expect(new Set(sections.map((section) => section.key)).size).toBe(3)
  })
})

describe('compareRules: in order', () => {
  it.each([
    ['an import', '# Claude\n\n@AGENTS.md\n'],
    ['an import in a sentence', 'Follow @./AGENTS.md.\n'],
    ['a link', 'Read [the rules](AGENTS.md#testing) first.\n'],
    ['a file that only names it', 'See AGENTS.md\n'],
    [
      'a sentence over two lines that names it',
      '# Claude\n\nAll rules are in AGENTS.md,\nread it first.\n',
    ],
  ])('%s', (_, text) => {
    expect(compare({ 'AGENTS.md': RULES, 'CLAUDE.md': text })).toMatchObject({
      verdict: 'agree',
      shared: 'AGENTS.md',
    })
  })

  it('an import with sections of its own, which are named', () => {
    const state = stateOf(
      {
        'AGENTS.md': RULES,
        'CLAUDE.md': 'Read AGENTS.md first.\n\n@AGENTS.md\n\n## Plan mode\n\nUse it.\n',
      },
      'CLAUDE.md',
    )
    expect(state).toMatchObject({ status: 'refers', readers: ['one'] })
    expect(titles(state?.own)).toEqual(['Plan mode'])
  })

  it('a link, and an import from a subfolder', () => {
    expect(
      compare({ 'AGENTS.md': RULES, 'CLAUDE.md': { linkTo: 'AGENTS.md', text: RULES } }).verdict,
    ).toBe('agree')
    expect(compare({ 'AGENTS.md': RULES, '.claude/CLAUDE.md': '@../AGENTS.md\n' }).verdict).toBe(
      'agree',
    )
  })

  it('a copy, whatever its white space, line endings and list markers', () => {
    const copy = RULES.replace('- Run', '*  Run').replaceAll('\n\n', '\n').replaceAll('\n', '\r\n')
    expect(stateOf({ 'AGENTS.md': RULES, 'CLAUDE.md': copy }, 'CLAUDE.md')?.status).toBe('same')
  })

  it('one file every installed agent reads, and a missing one', () => {
    expect(compare({ 'AGENTS.md': RULES }).verdict).toBe('agree')
    expect(compare({})).toMatchObject({ verdict: 'none', withoutRules: [] })
  })

  it('a personal file is never held against the shared one', () => {
    const state = stateOf({ 'AGENTS.md': RULES, 'CLAUDE.local.md': 'Mine.\n' }, 'CLAUDE.local.md')
    expect(state?.status).toBe('apart')
  })
})

describe('compareRules: drift', () => {
  it('names the sections that differ, that are missing and that are its own', () => {
    const state = stateOf(
      {
        'AGENTS.md': RULES,
        'CLAUDE.md': '# Claude\n\nWhat this is.\n\n## Testing\n\nNever.\n\n## Mine\n\nx\n',
      },
      'CLAUDE.md',
    )
    expect(state?.status).toBe('drifted')
    expect(titles(state?.differs)).toEqual(['Testing'])
    expect(titles(state?.missing)).toEqual(['Style'])
    expect(titles(state?.own)).toEqual(['Mine'])
  })

  it('does not take an import in code, or a mention beside other text, for a reference', () => {
    for (const mention of ['`@AGENTS.md`', '```\n@AGENTS.md\n```', 'AGENTS.md is for Codex.'])
      expect(
        stateOf(
          { 'AGENTS.md': RULES, 'CLAUDE.md': `${mention}\n\n## Testing\n\nNo.\n` },
          'CLAUDE.md',
        )?.status,
      ).toBe('drifted')
  })

  const twenty = Array.from({ length: 20 }, (_, i) => `- Rule ${i + 1}.`).join('\n')

  it.each([
    ['above a list', `Keep CLAUDE.md in step with this file.\n\n${twenty}\n`],
    ['in every rule', `${twenty.replaceAll('Rule', 'Read CLAUDE.md for rule')}\n`],
  ])('an AGENTS.md without headings that names CLAUDE.md %s stays the shared file', (_, text) => {
    const found = compare({
      'AGENTS.md': text,
      'CLAUDE.md': '# Claude\n\n## Plan mode\n\nUse it.\n',
    })
    expect(found).toMatchObject({ shared: 'AGENTS.md', verdict: 'drifted' })
  })

  it.each([
    ['a paragraph', 'AGENTS.md is for Codex.\n\nUse tabs.\n'],
    ['the next line', 'AGENTS.md is for Codex.\nUse tabs.\n'],
    ['the same line', 'AGENTS.md is for Codex. Use tabs.\n'],
    ['a list', 'AGENTS.md is for Codex\n- Use tabs\n'],
  ])('a CLAUDE.md without headings that names AGENTS.md is compared: rules in %s', (_, text) => {
    const state = stateOf({ 'AGENTS.md': RULES, 'CLAUDE.md': text }, 'CLAUDE.md')
    expect(state?.status).toBe('drifted')
    expect(titles(state?.missing)).toEqual(expect.arrayContaining(['Testing', 'Style']))
  })

  it('does not count sections as missing where every reader has the shared file too', () => {
    const state = stateOf({ 'AGENTS.md': RULES, 'GEMINI.md': '## Models\n\nx\n' }, 'GEMINI.md')
    expect(state).toMatchObject({ status: 'same', missing: [] })
  })

  it('names installed agents that find no rules', () => {
    expect(compare({ 'CLAUDE.md': RULES })).toMatchObject({
      verdict: 'drifted',
      shared: 'CLAUDE.md',
      withoutRules: ['two', 'three'],
    })
    const absent = [importer, { ...first, installed: false }]
    expect(compare({ 'CLAUDE.md': RULES }, absent).verdict).toBe('agree')
  })

  it('takes a file it could not read for unchecked', () => {
    expect(compare({ 'AGENTS.md': RULES, 'CLAUDE.md': {} }).verdict).toBe('unchecked')
    expect(compare({ 'AGENTS.md': {}, 'CLAUDE.md': RULES }).verdict).toBe('unchecked')
  })
})

describe('fixRules', () => {
  const drifted = {
    'AGENTS.md': RULES,
    'CLAUDE.md':
      '# Claude\n\nWhat this is.\n\n## Testing\n\nNever.\n\n## Tools\n\n### Plan mode\n\nUse it.\n',
  }

  it('points to the shared file and keeps the sections of its own, under their headings', () => {
    const after = fixed(drifted, 'CLAUDE.md')
    expect(after).toEqual({
      'AGENTS.md': RULES,
      'CLAUDE.md': '# Claude\n\n@AGENTS.md\n\n## Tools\n\n### Plan mode\n\nUse it.\n',
    })
    expect(compare(after).verdict).toBe('agree')
  })

  it('takes this file’s text for a section, or keeps both', () => {
    const mine = fixed(drifted, 'CLAUDE.md', { Testing: 'file' })
    expect(mine['AGENTS.md']).toBe(RULES.replace('- Run `bun test`.', 'Never.'))
    expect(mine['CLAUDE.md']).not.toContain('Never.')
    const both = fixed(drifted, 'CLAUDE.md', { Testing: 'both' })
    expect(both['AGENTS.md']).toBe(RULES)
    expect(both['CLAUDE.md']).toContain('## Testing\n\nNever.')
    for (const after of [mine, both]) expect(compare(after).verdict).toBe('agree')
  })

  it('moves a section of its own to the shared file, with its headings', () => {
    const after = fixed(drifted, 'CLAUDE.md', { 'Plan mode': 'file' })
    expect(after).toEqual({
      'AGENTS.md': `${RULES}\n## Tools\n\n### Plan mode\n\nUse it.\n`,
      'CLAUDE.md': '# Claude\n\n@AGENTS.md\n',
    })
    const importing = { 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md\n\n## Mine\n\nx\n' }
    expect(fixed(importing, 'CLAUDE.md', { Mine: 'file' })).toEqual({
      'AGENTS.md': `${RULES}\n## Mine\n\nx\n`,
      'CLAUDE.md': '@AGENTS.md\n',
    })
  })

  it('moves the rules to a new AGENTS.md when there is none', () => {
    const after = fixed({ 'CLAUDE.md': RULES }, 'CLAUDE.md')
    expect(after).toEqual({ 'AGENTS.md': RULES, 'CLAUDE.md': '# Project\n\n@AGENTS.md\n' })
    expect(compare(after).verdict).toBe('agree')
  })

  it('keeps line endings', () => {
    const crlf = { ...drifted, 'CLAUDE.md': drifted['CLAUDE.md'].replaceAll('\n', '\r\n') }
    expect(fixed(crlf, 'CLAUDE.md')['CLAUDE.md']).toMatch(/^# Claude\r\n\r\n@AGENTS\.md\r\n/)
  })

  it('has none for a link, a personal file, one it could not read, or one in order', () => {
    const none = (record: Parameters<typeof files>[0], name: string, readers = READERS) =>
      expect(fixRules(files(record), readers, name)).toBeUndefined()
    none({ 'AGENTS.md': RULES, 'CLAUDE.md': { linkTo: 'AGENTS.md', text: RULES } }, 'CLAUDE.md')
    none({ 'AGENTS.md': RULES, 'CLAUDE.local.md': 'x' }, 'CLAUDE.local.md')
    none({ 'AGENTS.md': RULES, 'CLAUDE.md': {} }, 'CLAUDE.md')
    none({ 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md' }, 'CLAUDE.md')
    // Its reader would not follow the import, and would lose the rules.
    none(drifted, 'CLAUDE.md', [{ ...importer, imports: false }, first])
  })
})

it('adds a rule under its heading, or under a new one', () => {
  expect(addRule(RULES, 'Learned', '- Ask first.')).toBe(`${RULES}\n## Learned\n\n- Ask first.\n`)
  expect(addRule(RULES, 'Testing', '- Ask first.')).toContain(
    '- Run `bun test`.\n- Ask first.\n\n## Style',
  )
})

describe('a rule learned from corrections', () => {
  const edit = (record: Parameters<typeof files>[0], rule = 'Ask first.') =>
    learnedRuleEdit(files(record), READERS, rule)

  it('goes to the shared file, under one heading', () => {
    const one = edit({ 'AGENTS.md': RULES, 'CLAUDE.md': '@AGENTS.md\n' })
    expect(one).toEqual({
      name: 'AGENTS.md',
      before: RULES,
      after: `${RULES}\n## Learned rules\n\n- Ask first.\n`,
    })
    expect(edit({ 'AGENTS.md': one?.after ?? '' }, 'Use\n tabs.')?.after).toBe(
      `${RULES}\n## Learned rules\n\n- Ask first.\n- Use tabs.\n`,
    )
    expect(edit({ 'CLAUDE.md': RULES })?.name).toBe('CLAUDE.md')
  })

  it('starts an AGENTS.md where there are no rules', () => {
    const after = '# Agent rules\n\n## Learned rules\n\n- Ask first.\n'
    expect(edit({})).toEqual({ name: 'AGENTS.md', before: undefined, after })
    expect(edit({ 'AGENTS.md': '' })).toEqual({ name: 'AGENTS.md', before: '', after })
  })

  it('is refused where the file cannot be read, and for no words', () => {
    expect(edit({ 'AGENTS.md': {} })).toBeUndefined()
    expect(edit({ 'AGENTS.md': RULES }, ' \n')).toBeUndefined()
  })
})

it('finds a rule that a file has already, however it is written there', () => {
  const have = files({ 'AGENTS.md': `${RULES}\n* Ask  FIRST, always\n`, 'CLAUDE.md': {} })
  expect(fileWithRule(have, 'Ask first always.')).toBe('AGENTS.md')
  expect(fileWithRule(have, 'Ask first')).toBe('AGENTS.md')
  expect(fileWithRule(have, 'ask fir')).toBeUndefined()
  expect(fileWithRule(have, '…')).toBeUndefined()
})
