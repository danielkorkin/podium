/**
 * The shell's type floor, enforced (POD-783).
 *
 * POD-450 established four semantic type roles and a 10.5px floor for ordinary
 * shell text, and nothing enforced it. POD-209 raised the floor to 11px. Six days later a 44-file theme rewrite
 * walked straight through the floor — the work list's status line fell from
 * 12px to 10.5px and the issue-ID prefix to 6.5px — and neither change is
 * mentioned in that commit's message. It was collateral drift, not a decision,
 * and no test could have told anyone.
 *
 * So: a call site may not invent a sub-floor size. Say it with a role class
 * (`type-micro` is the floor, 11px in both densities) and the density
 * switch keeps working; write `text-[9px]` and the shell quietly gets smaller
 * again the next time someone refactors past it.
 *
 * KNOWN_SUB_FLOOR is a debt ledger, not a config. It may only ever SHRINK — if
 * a file drops off the list it must not come back, and nothing new may join.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readAppStyles } from '@/test-support/app-styles'

const sourceRoot = resolve(import.meta.dirname, '..')

/** Anything below the 11px micro role written as an arbitrary value. */
const FLOOR = 11
const SUB_FLOOR = /text-\[(?:[6-9]|10)(?:\.\d+)?px\]/g

/**
 * Files that still carry pre-POD-783 sub-floor type. POD-807 cleared this debt;
 * do not add to it.
 */
const KNOWN_SUB_FLOOR = new Set<string>()

/**
 * The one thing smaller than the floor is a COUNT inside a small pill. It has a
 * role of its own, `type-badge` (10px), so a badge never needs an arbitrary size
 * and no file needs an exception. These are the places allowed to use the role;
 * a word set in it belongs at the floor instead.
 */
const BADGE_FILES = [
  // The shared count badge: its `count` size is a number and nothing else.
  'components/ui/badge.tsx',
  'features/concertmaster/dock/ConcertmasterRailCell.tsx',
  'features/issues/IssuePanelView.tsx',
  'features/issues/IssuesFilters.tsx',
  'features/workflows/RunProgress.tsx',
]

function productionSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return productionSources(path)
    if (!/\.tsx?$/.test(entry.name) || entry.name.includes('.test.')) return []
    return [path]
  })
}

function subFloorSites(): Map<string, string[]> {
  const byFile = new Map<string, string[]>()
  for (const path of productionSources(sourceRoot)) {
    const source = readFileSync(path, 'utf8')
    const hits: string[] = []
    for (const match of source.matchAll(SUB_FLOOR)) {
      const line = source.slice(0, match.index).split('\n').length
      hits.push(`${line}: ${match[0]}`)
    }
    if (hits.length > 0) byFile.set(relative(sourceRoot, path).replaceAll('\\', '/'), hits)
  }
  return byFile
}

describe('shell type floor', () => {
  it('lets no file drop text below the 11px micro role', () => {
    const offenders = [...subFloorSites()]
      .filter(([file]) => !KNOWN_SUB_FLOOR.has(file))
      .map(([file, hits]) => `  ${file}\n    ${hits.join('\n    ')}`)
    expect(
      offenders,
      `text below 11px. Use type-micro, or type-badge for a count in a pill:\n${offenders.join('\n')}`,
    ).toEqual([])
  })

  it('keeps the badge role to counts and initials', () => {
    const users = productionSources(sourceRoot)
      .filter((path) => /\btype-badge\b/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(sourceRoot, path).replaceAll('\\', '/'))
      .sort()
    expect(users).toEqual(BADGE_FILES)
  })

  it('keeps the debt ledger honest — a swept file must not stay on the list', () => {
    const remaining = subFloorSites()
    const stale = [...KNOWN_SUB_FLOOR].filter((file) => !remaining.has(file))
    expect(
      stale,
      `these files no longer carry sub-floor type — remove them from KNOWN_SUB_FLOOR\n` +
        `so the ledger can never grow back:\n` +
        stale.map((f) => `  ${f}`).join('\n'),
    ).toEqual([])
  })

  /**
   * The stylesheets are the other half of the surface, and the one that let the
   * `label-mono` section label sit at 8.5px unnoticed — a TSX scan never sees a
   * `@utility`. Every stylesheet under src counts, and none has a budget.
   */
  const stylesheets = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return stylesheets(path)
      return entry.name.endsWith('.css') ? [relative(sourceRoot, path).replaceAll('\\', '/')] : []
    })

  /**
   * DENSE SURFACES the floor does not govern, by selector prefix.
   *
   * The stylesheet half needs the same exception the call-site half does, and it
   * needs it MORE: a self-contained dense surface carries an internal type scale
   * of its own, so flattening it to the floor does not raise it to the floor —
   * it deletes the hierarchy inside it and leaves every line the same size.
   *
   * Scoped by selector rather than counted, because these blocks are read and
   * edited as one design. That is also the limit of the exception: a rule outside
   * them still fails below, so this cannot be used to smuggle
   * a sub-floor size into ordinary shell chrome.
   */
  const SANCTIONED_CSS_SURFACES: { prefix: RegExp; why: string }[] = [
    {
      prefix: /^\.cm-dock-count$/,
      why: 'the Concertmaster dock count badge inside a 16px pill',
    },
    {
      prefix: /^\.(hp-|health-popover)/,
      why: 'the quota / performance popover — a dense readout with its own 8.5–10px scale',
    },
    {
      prefix: /^\.waterfall-/,
      why:
        'the Flight Deck mission waterfall — a Gantt-style timeline whose labels ' +
        'annotate spans rather than being read as prose, on its own 8–9px mono scale',
    },
  ]

  /** Sub-floor `font-size` declarations, each attributed to the rule that owns it. */
  function cssSubFloorHits(source: string): { selector: string; line: number; decl: string }[] {
    const hits: { selector: string; line: number; decl: string }[] = []
    // Innermost blocks only: `[^{}]` on both sides cannot span a nested rule, so
    // an @media wrapper contributes its inner rules rather than one giant match.
    for (const block of source.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const body = block[2] ?? ''
      for (const decl of body.matchAll(/font(?:-size)?:[^;]*?(?<![\d.])(\d+(?:\.\d+)?)px/g)) {
        if (Number(decl[1]) >= FLOOR) continue
        const selector = (block[1] ?? '').trim().split('\n').pop()?.trim() ?? ''
        const at = (block.index ?? 0) + (block[1]?.length ?? 0) + 1 + (decl.index ?? 0)
        hits.push({ selector, line: source.slice(0, at).split('\n').length, decl: decl[0] })
      }
    }
    return hits
  }

  it.each(stylesheets(sourceRoot))('%s sets no text below the floor', (file) => {
    const hits = cssSubFloorHits(readFileSync(join(sourceRoot, file), 'utf8'))
      .filter((hit) => !SANCTIONED_CSS_SURFACES.some((s) => s.prefix.test(hit.selector)))
      .map((hit) => `${hit.line}: ${hit.selector} { ${hit.decl} }`)
    expect(hits, `Read the size from a --shell-type-* token instead:\n${hits.join('\n')}`).toEqual(
      [],
    )
  })

  /**
   * The sanctioned surfaces have to still EXIST. A renamed `.hp-` block would
   * otherwise leave a prefix here matching nothing, and the exception would read
   * as still load-bearing while guarding an empty set.
   */
  it('keeps every sanctioned CSS surface pointing at rules that exist', () => {
    const source = readAppStyles()
    const hits = cssSubFloorHits(source)
    const empty = SANCTIONED_CSS_SURFACES.filter(
      (surface) => !hits.some((hit) => surface.prefix.test(hit.selector)),
    ).map((surface) => `${surface.prefix} — ${surface.why}`)
    expect(
      empty,
      `these sanctioned surfaces no longer carry sub-floor type — drop them from\n` +
        `SANCTIONED_CSS_SURFACES so the exception cannot outlive what it excused:\n${empty.join('\n')}`,
    ).toEqual([])
  })

  it('holds the work list itself to the floor', () => {
    // The sidebar is what POD-783 was reported about; it carries no debt.
    const worklist = [...subFloorSites().keys()].filter((file) =>
      file.startsWith('features/worklist/'),
    )
    expect(worklist, `sub-floor type is back in the work list:\n${worklist.join('\n')}`).toEqual([])
  })
})
