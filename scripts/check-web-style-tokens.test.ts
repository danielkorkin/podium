import { describe, expect, it } from 'vitest'
import { definedTokens, styleHits } from './check-web-style-tokens'

const defined = definedTokens([':root { --ink: #111111; }', "style={{ '--row-gap': gap }}"])
const rules = (source: string, file: string) =>
  styleHits(source, file, defined).map((hit) => `${hit.rule} ${hit.line}`)

describe('web style token check', () => {
  it('accepts values on the scale', () => {
    expect(
      rules(
        '.a { color: var(--ink); gap: var(--row-gap); font-size: 13px; border-radius: 8px; z-index: 2; transition: color 150ms }',
        'a.css',
      ),
    ).toEqual([])
    expect(rules('<i className="text-[13px] rounded-md z-10 text-text-dim" />', 'a.tsx')).toEqual(
      [],
    )
  })

  it('reports each kind of stray in CSS, with its line', () => {
    expect(
      rules(
        '.a { color: var(--inkk);\nfont-size: 12.5px;\nborder-radius: 7px;\nbackground: #abcdef;\nz-index: 60;\ntransition: color .2s }',
        'a.css',
      ),
    ).toEqual(['undefined-token 1', 'type 2', 'radius 3', 'color 4', 'layer 5', 'duration 6'])
  })

  it('reports each kind of stray in class names', () => {
    expect(
      rules(
        '<i className="text-[12.5px] rounded-[7px] bg-amber-500 text-foreground/60 z-[60] duration-200" />',
        'a.tsx',
      ),
    ).toEqual(['type 1', 'radius 1', 'color 1', 'faded-text 1', 'layer 1', 'duration 1'])
  })

  it('ignores comments, and variables with a fallback', () => {
    expect(rules('/* #abcdef 7px var(--gone) */ .a { width: var(--gone, 4px) }', 'a.css')).toEqual(
      [],
    )
  })
})
