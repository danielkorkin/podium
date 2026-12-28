/**
 * DO A PROJECT'S RULES FILES AGREE (`AGENTS.md`, `CLAUDE.md`, …), and how to make them. Pure text:
 * the machine reads the files, a person sees every change before it is written.
 *
 * One file is the SHARED one: `AGENTS.md` when there is one. The others are held against it,
 * section by section, passing over white space, line endings and list markers:
 *
 * - One that is a link to it, or imports or links to it, agrees, whatever else it says: the rest is
 *   for the agents that read that file.
 * - One that is its own text has DRIFTED when a section of the same heading says something else, or
 *   when an agent reads it and not the shared file, and so misses sections of that.
 * - Sections only it has are its own. They are named, and are no drift.
 * - One that could not be read is unchecked, never in order.
 */

/** The file agents share, by the name most of them read. */
export const SHARED_RULES_FILE = 'AGENTS.md'

/** A rules file in one folder, by its path from there (`CLAUDE.md`, `.claude/CLAUDE.md`). */
export interface RulesFile {
  readonly name: string
  /** Absent: it could not be read. */
  readonly text?: string | undefined
  /** The file it is a link to, by its path from the same folder. */
  readonly linkTo?: string | undefined
}

/** What an agent program reads in a folder (`HarnessProjectRules` in `@podium/harness`). */
export interface RulesReader {
  readonly harness: string
  readonly installed: boolean
  /** Every file of the first list that has one. */
  readonly reads: readonly (readonly string[])[]
  readonly imports: boolean
  readonly apart: readonly string[]
}

export type RulesFileStatus =
  /** The one the others are held against. */
  | 'shared'
  /** A link to another file. */
  | 'link'
  /** Imports the shared file, or links to it. */
  | 'refers'
  /** Its own copy, and nothing in it differs. */
  | 'same'
  | 'drifted'
  /** Different on purpose: a personal file, or an override. */
  | 'apart'
  /** It, or the shared file, could not be read. */
  | 'unread'

/** One section of a rules file, as a person picks it. */
export interface RulesSection {
  /** Its place among the headings; two of the same heading have two keys. */
  readonly key: string
  readonly title: string
}

export interface RulesFileState {
  readonly name: string
  readonly status: RulesFileStatus
  /** The agent programs that read it here. */
  readonly readers: readonly string[]
  /** In both, with different text. */
  readonly differs: readonly RulesSection[]
  /** In the shared file, and never seen by some of this file's readers. */
  readonly missing: readonly RulesSection[]
  /** Only this file's readers have these; none of it is an error. */
  readonly own: readonly RulesSection[]
}

export interface RulesComparison {
  /** `unchecked`: nothing differs in what could be read, and something could not. */
  readonly verdict: 'none' | 'agree' | 'drifted' | 'unchecked'
  readonly shared: string | undefined
  readonly files: readonly RulesFileState[]
  /** Installed agent programs that find no rules here, though there are some. */
  readonly withoutRules: readonly string[]
}

// Sections

/** A part of a Markdown file: one heading and the text under it, up to the next heading. */
export interface MarkdownSection extends RulesSection {
  /** The keys of the headings above it. */
  readonly above: readonly string[]
  /** The heading line; empty for text above the first heading. */
  readonly heading: string
  /** The lines under it, each with its line break. */
  readonly body: string
}

/** The text above the title, and the text that follows it. */
const TOP = 'top'
const INTRODUCTION = 'introduction'

interface Line {
  readonly text: string
  readonly code: boolean
}

/** The lines, and which of them are in a fenced code block. */
function linesOf(text: string): Line[] {
  let fence: string | undefined
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (fence === undefined) {
        if (mark) fence = mark[1] as string
        return { text: line, code: mark !== null }
      }
      const open = fence
      const [, run = '', after = ''] = mark ?? []
      if (run[0] === open[0] && run.length >= open.length && after.trim() === '') fence = undefined
      return { text: line, code: true }
    })
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/

/**
 * A Markdown file by its headings; the parts, put together again with {@link markdownOf}, are the
 * file. A single `#` heading at the start is the file's title, and its text the introduction.
 */
export function markdownSections(text: string): MarkdownSection[] {
  const lines = linesOf(text)
  const headings = lines.flatMap((line) =>
    line.code ? [] : ((HEADING.exec(line.text) ?? [])[1] ?? []),
  )
  const titled = headings[0] === '#' && headings.filter((marks) => marks === '#').length === 1
  const sections: MarkdownSection[] = []
  const seen = new Map<string, number>()
  let trail: { level: number; key: string }[] = []
  let body: string[] = []
  let current: Omit<MarkdownSection, 'body'> = {
    ...(titled
      ? { key: TOP, title: 'Text above the title' }
      : { key: INTRODUCTION, title: 'Introduction' }),
    above: [],
    heading: '',
  }
  const close = (): void => {
    sections.push({ ...current, body: body.map((line) => `${line}\n`).join('') })
    body = []
  }
  for (const line of lines) {
    const found = line.code ? null : HEADING.exec(line.text)
    if (!found) {
      body.push(line.text)
      continue
    }
    close()
    const level = (found[1] as string).length
    const heading = line.text
    if (titled && level === 1) {
      current = { key: INTRODUCTION, title: 'Introduction', above: [], heading }
      continue
    }
    trail = trail.filter((parent) => parent.level < level)
    const above = trail.map((parent) => parent.key)
    const path = `${above.at(-1) ?? ''}/${(found[2] as string).toLowerCase()}`
    const nth = (seen.get(path) ?? 0) + 1
    seen.set(path, nth)
    const key = nth === 1 ? path : `${path}#${nth}`
    trail.push({ level, key })
    current = {
      key,
      title: nth === 1 ? (found[2] as string) : `${found[2]} (${nth})`,
      above,
      heading,
    }
  }
  close()
  return sections
}

const render = (section: MarkdownSection): string =>
  section.heading === '' ? section.body : `${section.heading}\n${section.body}`

/** The file that {@link markdownSections} took apart. */
export const markdownOf = (sections: readonly MarkdownSection[]): string =>
  sections.map(render).join('').replace(/\n$/, '')

const hasText = (section: MarkdownSection): boolean => section.body.trim() !== ''

/** The text as it is compared: white space and list markers make no difference, code does. */
function comparable(body: string): string {
  return linesOf(body)
    .map(({ text, code }) =>
      (code ? text : text.replace(/^(\s*)[*+-](?=\s)/, '$1-').replace(/^(\s*\d+)\)(?=\s)/, '$1.'))
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n')
}

interface Differences {
  readonly differs: readonly MarkdownSection[]
  readonly missing: readonly MarkdownSection[]
  readonly own: readonly MarkdownSection[]
  /** Those that differ and its own, in the file's order. */
  readonly apart: readonly MarkdownSection[]
  readonly same: ReadonlySet<string>
}

function differencesOf(shared: string, text: string): Differences {
  const theirs = new Map(
    markdownSections(shared)
      .filter(hasText)
      .map((section) => [section.key, section]),
  )
  const mine = markdownSections(text).filter(hasText)
  const keys = new Set(mine.map((section) => section.key))
  const differs: MarkdownSection[] = []
  const own: MarkdownSection[] = []
  const same = new Set<string>()
  for (const section of mine) {
    const other = theirs.get(section.key)
    if (!other) own.push(section)
    else if (comparable(other.body) === comparable(section.body)) same.add(section.key)
    else differs.push(section)
  }
  return {
    differs,
    own,
    apart: mine.filter((section) => !same.has(section.key)),
    same,
    missing: [...theirs.values()].filter((section) => !keys.has(section.key)),
  }
}

// References

/** Where a path written in `from` leads, from the same folder as `from`. */
function resolvePath(from: string, path: string): string {
  const parts = from.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}

/** The path that names `to` in `from`. */
function pathBetween(from: string, to: string): string {
  return `${'../'.repeat(from.split('/').length - 1)}${to}`
}

/** Whether a file imports or links to another. */
function pointsTo(file: RulesFile, target: string): boolean {
  const prose = linesOf(file.text ?? '')
    .filter((line) => !line.code)
    .map((line) => line.text.replace(/`[^`]*`/g, ''))
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
  const paths = [
    ...[...prose.matchAll(/(?:^|\s)@(\S+)/g)].map((found) =>
      (found[1] as string).replace(/[.,;:)]+$/, ''),
    ),
    ...[...prose.matchAll(/\]\(\s*<?([^)>\s]+)/g)].map((found) => found[1] as string),
  ]
  return paths.some((path) => {
    const [plain = ''] = path.split('#')
    return plain !== '' && resolvePath(file.name, plain) === target
  })
}

/** The most sentences a file has that only sends its reader on. */
const SENT_ON_MAX = 3

/**
 * Whether all a file does is send its reader to another: "See CLAUDE.md". A file can name another
 * and still have rules, so beside headings every sentence must name it, and there are few. Any
 * other file is compared.
 */
function onlyNames(file: RulesFile, target: string): boolean {
  const sections = markdownSections(file.text ?? '')
  if (sections.some(({ key }) => key !== TOP && key !== INTRODUCTION)) return false
  const sentences = sections
    .flatMap(({ body }) => body.split(/\n\s*\n|\n(?=\s*(?:[*+-]|\d+[.)])\s)|(?<=[.!?:;])\s+/))
    .filter((sentence) => sentence.trim() !== '')
  return (
    sentences.length > 0 &&
    sentences.length <= SENT_ON_MAX &&
    sentences.every((sentence) => sentence.includes(target))
  )
}

const refersTo = (file: RulesFile, target: string): boolean =>
  pointsTo(file, target) || onlyNames(file, target)

/** Whether a section has nothing but the reference: every paragraph names the target. */
const onlyRefers = (section: MarkdownSection, target: string): boolean =>
  section.body
    .trim()
    .split(/\n\s*\n/)
    .every((paragraph) => paragraph.includes(target))

// The comparison

const isEmpty = (file: RulesFile): boolean => file.text !== undefined && file.text.trim() === ''

/** The files an agent program reads, of those that are here. */
export function rulesReadBy(
  reader: Pick<RulesReader, 'reads'>,
  names: ReadonlySet<string>,
): readonly string[] {
  for (const list of reader.reads) {
    const here = list.filter((name) => names.has(name))
    if (here.length > 0) return here
  }
  return []
}

interface Folder {
  readonly byName: ReadonlyMap<string, RulesFile>
  readonly readers: readonly { reader: RulesReader; reads: readonly string[] }[]
  readonly apart: ReadonlySet<string>
}

function folderOf(files: readonly RulesFile[], readers: readonly RulesReader[]): Folder {
  // Agent programs pass over an empty file.
  const byName = new Map(files.filter((file) => !isEmpty(file)).map((file) => [file.name, file]))
  const names = new Set(byName.keys())
  return {
    byName,
    readers: readers.map((reader) => ({ reader, reads: rulesReadBy(reader, names) })),
    apart: new Set(readers.flatMap((reader) => reader.apart)),
  }
}

/** The file itself, or the one it is a link to. */
const targetOf = (folder: Folder, name: string): string => folder.byName.get(name)?.linkTo ?? name

const readersOf = (folder: Folder, name: string) =>
  folder.readers.filter(({ reads }) => reads.includes(name))

function sharedOf(folder: Folder): RulesFile | undefined {
  const compared = [...folder.byName.values()].filter(
    (file) => file.linkTo === undefined && !folder.apart.has(file.name),
  )
  const named = folder.byName.get(targetOf(folder, SHARED_RULES_FILE))
  if (named) {
    // An `AGENTS.md` that only says "see CLAUDE.md" leaves that one as the shared file.
    const sentTo = compared.find(
      (file) =>
        file.name !== named.name && onlyNames(named, file.name) && !refersTo(file, named.name),
    )
    return sentTo ?? named
  }
  return compared.sort(
    (a, b) => readersOf(folder, b.name).length - readersOf(folder, a.name).length,
  )[0]
}

/** Whether an agent program that reads these files has the shared one among them. */
const hasShared = (folder: Folder, reads: readonly string[], shared: string): boolean =>
  reads.some((name) => {
    const target = targetOf(folder, name)
    const file = folder.byName.get(target)
    return target === shared || (file !== undefined && refersTo(file, shared))
  })

/** Hold the rules files of one folder against each other. */
export function compareRules(
  files: readonly RulesFile[],
  readers: readonly RulesReader[],
): RulesComparison {
  const folder = folderOf(files, readers)
  const shared = sharedOf(folder)
  const states = [...folder.byName.values()].map((file): RulesFileState => {
    const reading = readersOf(folder, file.name)
    const state = (
      status: RulesFileStatus,
      found: Partial<Pick<RulesFileState, 'differs' | 'missing' | 'own'>> = {},
    ): RulesFileState => ({
      name: file.name,
      status,
      readers: reading.map(({ reader }) => reader.harness),
      differs: [],
      missing: [],
      own: [],
      ...found,
    })
    if (file.name === shared?.name) return state(file.text === undefined ? 'unread' : 'shared')
    if (file.linkTo !== undefined) return state('link')
    if (folder.apart.has(file.name)) return state('apart')
    if (!shared || shared.text === undefined || file.text === undefined) return state('unread')
    const { differs, missing, own, apart } = differencesOf(shared.text, file.text)
    const named = (sections: readonly MarkdownSection[]): RulesSection[] =>
      sections.map(({ key, title }) => ({ key, title }))
    // With the shared file beside it, another text under the same heading adds to that.
    if (refersTo(file, shared.name))
      return state('refers', { own: named(apart.filter((s) => !onlyRefers(s, shared.name))) })
    const unseen = reading.some(({ reads }) => !hasShared(folder, reads, shared.name))
    const found = {
      differs: named(differs),
      missing: unseen ? named(missing) : [],
      own: named(own),
    }
    return state(found.differs.length + found.missing.length > 0 ? 'drifted' : 'same', found)
  })
  const withoutRules = shared
    ? folder.readers
        .filter(({ reader, reads }) => reader.installed && reads.length === 0)
        .map(({ reader }) => reader.harness)
    : []
  const has = (status: RulesFileStatus): boolean => states.some((state) => state.status === status)
  return {
    shared: shared?.name,
    files: states,
    withoutRules,
    verdict:
      withoutRules.length > 0 || has('drifted')
        ? 'drifted'
        : has('unread')
          ? 'unchecked'
          : shared
            ? 'agree'
            : 'none',
  }
}

// The fix

/** Whose text a section with two versions ends up with; `both`: each file keeps its own. */
export type RulesChoice = 'shared' | 'file' | 'both'

export interface RulesEdit {
  readonly name: string
  /** Absent: the file is new. */
  readonly before: string | undefined
  readonly after: string
}

/** Ends in one line break, and has the line endings the file had. */
const finished = (after: string, before: string | undefined): string => {
  const text = `${after.trimEnd()}\n`
  return before?.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text
}

/**
 * A rules file with a section put in: in place of the one with its key, else after the last one
 * under the same heading, else at the end, with the headings above it that are not there yet.
 */
function withSection(
  sections: readonly MarkdownSection[],
  section: MarkdownSection,
  from: readonly MarkdownSection[],
): MarkdownSection[] {
  const put = { ...section, body: `${section.body.trimEnd()}\n\n` }
  const at = sections.findIndex((candidate) => candidate.key === section.key)
  if (at >= 0) return sections.map((old, i) => (i === at ? { ...old, body: put.body } : old))
  if (section.key === TOP) return [put, ...sections]
  const there = new Set(sections.map((candidate) => candidate.key))
  const parent = section.above.findLast((key) => there.has(key))
  const headings = from
    .filter((candidate) => section.above.includes(candidate.key) && !there.has(candidate.key))
    .map((candidate) => ({ ...candidate, body: '\n' }))
  const after =
    parent === undefined
      ? sections.length
      : sections.findLastIndex((s) => s.key === parent || s.above.includes(parent)) + 1
  const last = sections[after - 1] as MarkdownSection
  return [
    ...sections.slice(0, after - 1),
    // A blank line before the new heading.
    { ...last, body: hasText(last) ? `${last.body.trimEnd()}\n\n` : '\n' },
    ...headings,
    put,
    ...sections.slice(after),
  ]
}

/** A rules file with one more section at its end, for a rule that comes from elsewhere. */
export function addRule(text: string, heading: string, body: string): string {
  const [section] = markdownSections(`## ${heading}\n\n${body}`).slice(-1)
  const sections = markdownSections(text)
  const key = `${(section as MarkdownSection).key}`
  const there = sections.find((candidate) => candidate.key === key)
  const added = there
    ? { ...there, body: `${there.body.trimEnd()}\n${body}` }
    : (section as MarkdownSection)
  return finished(markdownOf(withSection(sections, added, [])), text)
}

/** What makes a repeated correction a proposed rule (POD-8). */
export const RULE_PROPOSALS = {
  /** Whether it is on for a person who never chose. */
  onByDefault: false as boolean,
  /** This many sessions of one project in which the person said it. */
  sessions: 3,
  /** At most this many open at once in one project; the rest wait their turn. */
  openPerProject: 5,
  /** A rule is one sentence of at most this many characters. */
  maxCharacters: 300,
  /** The most corrections one session records. */
  perSession: 20,
} as const

/** The section a rule learned from corrections goes under. */
export const LEARNED_RULES_HEADING = 'Learned rules'

/**
 * The change that adds one rule for every agent: to the shared file, or to a new `AGENTS.md` when
 * the folder has none. Undefined: the file to change could not be read, or leads elsewhere.
 */
export function learnedRuleEdit(
  files: readonly RulesFile[],
  readers: readonly RulesReader[],
  rule: string,
): RulesEdit | undefined {
  const text = rule.replace(/\s+/g, ' ').trim()
  if (text === '') return undefined
  const folder = folderOf(files, readers)
  const shared = sharedOf(folder)
  // An empty `AGENTS.md` is no shared file yet, but it is there.
  const present = shared ?? files.find((file) => file.name === SHARED_RULES_FILE)
  if (present && (present.text === undefined || present.linkTo !== undefined)) return undefined
  const before = present?.text
  const from = before?.trim() ? before : '# Agent rules\n'
  return {
    name: present?.name ?? SHARED_RULES_FILE,
    before,
    after: addRule(from, LEARNED_RULES_HEADING, `- ${text}`),
  }
}

/**
 * What stands in a file for the shared rules. Undefined: some agent program reads this file, not
 * the shared one, and follows no import, so only the text itself would reach it.
 */
function pointerIn(folder: Folder, name: string, shared: string): string | undefined {
  const path = pathBetween(name, shared)
  const lacking = readersOf(folder, name).filter(
    ({ reads }) => !reads.some((read) => targetOf(folder, read) === shared),
  )
  if (lacking.length === 0) return `The rules every agent shares are in [${shared}](${path}).`
  return lacking.every(({ reader }) => reader.imports) ? `@${path}` : undefined
}

/**
 * The change that makes a file agree with the shared one, in the order it is written: the shared
 * file first, so no rule is ever in neither. Undefined: there is nothing to change, or it is not
 * Podium's to change (a link, a personal file, one that could not be read).
 *
 * - A drifted file keeps its title and the sections only it has, and points to the shared file for
 *   the rest. For a section with two versions `choices` says, by key, whose text stays; without a
 *   choice the shared one.
 * - A section only it has moves to the shared file with the choice `file`.
 * - `name` is the shared file itself, and that is no `AGENTS.md`: the rules move there, and this
 *   file points to them.
 */
export function fixRules(
  files: readonly RulesFile[],
  readers: readonly RulesReader[],
  name: string,
  choices: ReadonlyMap<string, RulesChoice> = new Map(),
): readonly RulesEdit[] | undefined {
  const folder = folderOf(files, readers)
  const comparison = compareRules(files, readers)
  const state = comparison.files.find((candidate) => candidate.name === name)
  const file = folder.byName.get(name)
  const shared = comparison.shared ? folder.byName.get(comparison.shared) : undefined
  if (!state || !shared || shared.text === undefined || file?.text === undefined) return undefined
  if (state.status === 'shared') return movedToShared(files, readers, comparison, file.text, name)
  if (!['drifted', 'refers', 'same'].includes(state.status)) return undefined

  const sections = markdownSections(file.text)
  const { differs, apart, same } = differencesOf(shared.text, file.text)
  const moved = apart.filter((section) => choices.get(section.key) === 'file')
  if (state.status !== 'drifted' && moved.length === 0) return undefined
  const edits: RulesEdit[] = []
  if (moved.length > 0) {
    const text = markdownOf(
      moved.reduce(
        (into, section) => withSection(into, section, sections),
        markdownSections(shared.text),
      ),
    )
    edits.push({ name: shared.name, before: shared.text, after: finished(text, shared.text) })
  }
  // A plain copy of the shared rules goes on being one.
  if (state.status === 'same') return edits

  const gone = new Set(moved.map((section) => section.key))
  const drifted = state.status === 'drifted'
  if (drifted) {
    for (const key of same) gone.add(key)
    for (const { key } of differs) if (choices.get(key) !== 'both') gone.add(key)
  }
  const pointer = drifted ? pointerIn(folder, name, shared.name) : undefined
  if (drifted && pointer === undefined) return undefined
  const kept = sections.filter((section) => !gone.has(section.key) && hasText(section))
  // A kept section stays under the headings it was under.
  const needed = new Set(kept.flatMap((section) => section.above))
  const parts = sections.flatMap((section): string[] => {
    const starts = section.key === TOP || section.key === INTRODUCTION
    const text = kept.includes(section)
      ? render(section)
      : starts || needed.has(section.key)
        ? section.heading
        : ''
    const part = text.trim()
    return [
      ...(part ? [part] : []),
      ...(section.key === INTRODUCTION && pointer !== undefined ? [pointer] : []),
    ]
  })
  edits.push({ name, before: file.text, after: finished(parts.join('\n\n'), file.text) })
  return edits
}

/** The shared rules go into an `AGENTS.md`, and the file that held them points to it. */
function movedToShared(
  files: readonly RulesFile[],
  readers: readonly RulesReader[],
  comparison: RulesComparison,
  text: string,
  name: string,
): readonly RulesEdit[] | undefined {
  if (comparison.verdict !== 'drifted') return undefined
  // Only a missing or empty one may be filled: anything else has text or leads elsewhere.
  const present = files.find((candidate) => candidate.name === SHARED_RULES_FILE)
  if (present && (present.linkTo !== undefined || !isEmpty(present))) return undefined
  const others = files.filter((candidate) => candidate !== present)
  // With it there, some agent programs read it in place of this file.
  const then = folderOf([...others, { name: SHARED_RULES_FILE, text }], readers)
  const pointer = pointerIn(then, name, SHARED_RULES_FILE)
  if (pointer === undefined) return undefined
  const title = markdownSections(text).find((section) => section.key === INTRODUCTION)?.heading
  return [
    { name: SHARED_RULES_FILE, before: present?.text, after: text },
    { name, before: text, after: finished(`${title ? `${title}\n\n` : ''}${pointer}`, text) },
  ]
}

/** Words alone: case, punctuation and spacing make no difference. */
const words = (text: string): string =>
  ` ${text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `

/** The first of these files that has this rule already, word for word. */
export function fileWithRule(files: readonly RulesFile[], rule: string): string | undefined {
  const wanted = words(rule)
  if (wanted.trim() === '') return undefined
  return files.find((file) => file.text !== undefined && words(file.text).includes(wanted))?.name
}
