/**
 * Keeps new values outside the web app's scales from joining the old ones.
 *
 * Tokens live in apps/web/src/index.css; DESIGN.md says what each step is for and
 * which one replaces an old value (§7). A `var()` that names nothing is always an
 * error, because the browser drops the whole declaration in silence. Everything
 * else is a ratchet:
 * the baseline records how many off-scale values each file still has, and a file
 * may only go down. Lower counts pass without touching the baseline, so parallel
 * branches do not meet in it; `--update` writes the new, lower numbers.
 *
 * Spacing is not checked: 3, 5, 7 and 9px are still a fifth of all lengths.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const BASELINE = 'scripts/web-style-tokens-baseline.json'
const SOURCE = 'apps/web/src'

type Counts = Record<string, Record<string, number>>
export type Hit = { rule: string; line: number; text: string }

/** Set at runtime by Base UI on its popups. */
const LIBRARY_VARS = new Set([
  '--anchor-height',
  '--anchor-width',
  '--available-height',
  '--available-width',
  '--transform-origin',
])
/** The token definitions themselves, and the file-type icons' own palette. */
const NOT_COUNTED = new Set(['index.css', 'lib/motion/motion.css', 'features/files/file-icon.tsx'])

const TYPE = new Set([10, 11, 12, 13, 15, 17, 22])
const RADIUS = new Set([0, 1, 2, 4, 6, 8, 12])
const DURATION = new Set([0, 100, 150, 220])
const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'

const HINT: Record<string, string> = {
  'undefined-token': 'this name is defined nowhere, so the declaration is dropped',
  type: 'use a type-* role, or 11, 12, 13, 15, 17 or 22px',
  radius: 'use rounded-sm/md/lg/xl (4, 6, 8, 12px) or rounded-full',
  color: 'use a theme token, so both themes stay readable',
  'faded-text': 'use text-text-dim; faded text falls under 4.5:1',
  layer: 'use a --layer-* token',
  duration: 'use --motion-press, --motion-state or --motion-structure',
}

const px = (value: string) => Number.parseFloat(value)

/** Comments become spaces, so their examples do not count and lines still match. */
function withoutComments(source: string, css: boolean): string {
  const blank = (text: string) => text.replace(/[^\n]/g, ' ')
  const plain = source.replace(/\/\*[\s\S]*?\*\//g, blank)
  return css ? plain : plain.replace(/(^|\s)\/\/[^\n]*/g, blank)
}

export function styleHits(source: string, file: string, defined: ReadonlySet<string>): Hit[] {
  const css = file.endsWith('.css')
  const text = withoutComments(source, css)
  const hits: Hit[] = []
  const scan = (rule: string, pattern: RegExp, bad: (match: RegExpMatchArray) => boolean) => {
    for (const match of text.matchAll(pattern)) {
      if (!bad(match)) continue
      const line = text.slice(0, match.index).split('\n').length
      hits.push({ rule, line, text: match[0].trim() })
    }
  }
  const missing = (match: RegExpMatchArray) =>
    !defined.has(match[1] ?? '') && !LIBRARY_VARS.has(match[1] ?? '')
  scan('undefined-token', /var\((--[\w-]+)\s*\)/g, missing)
  if (!css) scan('undefined-token', /[a-z]-\((--[\w-]+)\)/g, missing)
  if (NOT_COUNTED.has(file)) return hits

  if (css) {
    scan('type', /font(?:-size)?:[^;}]*?(?<![\d.])([\d.]+)px/g, (m) => !TYPE.has(px(m[1] ?? '')))
    scan('radius', /border[a-z-]*-radius:[^;}]*/g, (m) =>
      [...m[0].matchAll(/(?<![\d.])([\d.]+)px/g)].some(
        (n) => !RADIUS.has(px(n[1] ?? '')) && px(n[1] ?? '') < 99,
      ),
    )
    scan('color', /#[0-9a-f]{3,8}\b(?![^;{}]*\{)|\brgba?\(/gi, () => true)
    scan('layer', /z-index:\s*(\d+)/g, (m) => Number(m[1]) >= 20)
    scan('duration', /(?<![\w.-])([\d.]+)(m?s)\b/g, (m) => {
      const ms = px(m[1] ?? '') * (m[2] === 's' ? 1000 : 1)
      return !DURATION.has(ms)
    })
    return hits
  }
  scan('type', /\btext-\[([\d.]+)(px|rem)\]/g, (m) => m[2] === 'rem' || !TYPE.has(px(m[1] ?? '')))
  scan('radius', /\brounded(?:-[a-z]{1,2})?-\[([\d.]+)px\]/g, (m) => !RADIUS.has(px(m[1] ?? '')))
  scan('color', new RegExp(`-(?:${PALETTE})-\\d{2,3}\\b|-\\[#[0-9a-f]{3,8}\\]`, 'gi'), () => true)
  scan(
    'faded-text',
    /\btext-(?:foreground|muted-foreground|text-dim|text-faint|label)\/\d+/g,
    () => true,
  )
  scan('layer', /\bz-(?:\[(\d+)\]|(\d+)\b)/g, (m) => Number(m[1] ?? m[2]) >= 20)
  scan('duration', /\bduration-\[?(\d+)/g, (m) => !DURATION.has(Number(m[1])))
  return hits
}

export function definedTokens(sources: Iterable<string>): Set<string> {
  const names = new Set<string>()
  for (const source of sources) {
    // `--x: …` in CSS, `'--x': …` in a style object, `setProperty('--x', …)`,
    // `[--x:…]` in a class, and `@property --x`.
    for (const match of source.matchAll(/(--[\w-]+)['"`\]]*\s*:|@property\s+(--[\w-]+)/g))
      names.add(match[1] ?? match[2] ?? '')
    for (const match of source.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g))
      names.add(match[1] ?? '')
  }
  return names
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'test-support' ? [] : sources(path)
    return /\.(css|tsx?)$/.test(entry.name) && !/\.(test|fixture)\./.test(entry.name) ? [path] : []
  })
}

function main(): void {
  const root = join(process.cwd(), SOURCE)
  const files = new Map(
    sources(root).map((path) => [
      relative(root, path).replaceAll('\\', '/'),
      readFileSync(path, 'utf8'),
    ]),
  )
  const defined = definedTokens(files.values())
  const found: Counts = {}
  const lines: Record<string, Hit[]> = {}
  for (const [file, source] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const hit of styleHits(source, file, defined)) {
      found[hit.rule] ??= {}
      const counts = found[hit.rule] ?? {}
      counts[file] = (counts[file] ?? 0) + 1
      const key = `${hit.rule} ${file}`
      lines[key] = [...(lines[key] ?? []), hit]
    }
  }
  const undefinedTokens = found['undefined-token'] ?? {}
  delete found['undefined-token']
  const baseline: Counts = JSON.parse(readFileSync(BASELINE, 'utf8'))
  let failed = false
  const report = (rule: string, file: string, allowed: number) => {
    failed = true
    const hits = lines[`${rule} ${file}`] ?? []
    console.error(`${file}: ${rule} ${hits.length}, allowed ${allowed}. ${HINT[rule]}`)
    for (const hit of hits) console.error(`  ${file}:${hit.line} ${hit.text}`)
  }
  for (const file of Object.keys(undefinedTokens)) report('undefined-token', file, 0)
  if (process.argv.includes('--update')) {
    if (!failed) writeFileSync(BASELINE, `${JSON.stringify(found, null, 2)}\n`)
  } else {
    for (const [rule, counts] of Object.entries(found))
      for (const [file, count] of Object.entries(counts)) {
        const allowed = baseline[rule]?.[file] ?? 0
        if (count > allowed) report(rule, file, allowed)
      }
  }
  const total = (counts: Counts) =>
    Object.values(counts)
      .flatMap((byFile) => Object.values(byFile))
      .reduce((sum, n) => sum + n, 0)
  console.log(
    `Web style tokens: ${total(found)} off-scale values left (baseline ${total(baseline)})`,
  )
  if (failed) process.exitCode = 1
}

if (import.meta.main) main()
