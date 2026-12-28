/**
 * A JUNIT XML REPORT, READ FOR ITS TEST CASES (POD-13).
 *
 * Every runner writes its own flavour, so only what they share is read: `<testcase>` with a
 * `<failure>`, `<error>` or `<skipped>` inside. The totals a suite states about itself are not
 * used: some runners count reruns in them, and some leave them out. A suite may also fail outside
 * any test (a file that does not load); that counts as one failure under the suite's name.
 *
 * The scan is linear and expands nothing but the five XML entities and character references, so a
 * report cannot make it load or build anything. A report that ends in the middle is refused: it is
 * what a stopped runner leaves behind.
 */
import { type IssueTestFailure, TEST_FAILURE_TEXT_MAX } from '@podium/model'

export interface JunitReport {
  readonly passed: number
  readonly failed: number
  readonly skipped: number
  readonly failures: readonly IssueTestFailure[]
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

const decode = (text: string): string =>
  text.replace(
    /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/giu,
    (whole, hex, dec, name) => {
      if (name) return NAMED[String(name).toLowerCase()] ?? whole
      const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec, 10)
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : whole
    },
  )

const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'u').exec(tag)
  const value = found?.[1] ?? found?.[2]
  return value === undefined ? undefined : decode(value).trim() || undefined
}

/** The index after the `>` that ends the tag at `at`; quotes may hold a `>`. -1: it never ends. */
function tagEnd(xml: string, at: number): number {
  let quote = ''
  for (let i = at; i < xml.length; i += 1) {
    const char = xml[i] as string
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return i + 1
  }
  return -1
}

const short = (text: string): string =>
  text.length <= TEST_FAILURE_TEXT_MAX ? text : `${text.slice(0, TEST_FAILURE_TEXT_MAX - 1)}…`
const firstLine = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? ''

interface Open {
  readonly name: string
  readonly tag: string
}

/** The report's test cases, or `undefined` when the text is not a whole JUnit report. */
export function readJunit(xml: string, failuresMax: number): JunitReport | undefined {
  const open: Open[] = []
  const failures: IssueTestFailure[] = []
  let passed = 0
  let failed = 0
  let skipped = 0
  let root: string | undefined
  /** Of the test case that is open now. */
  let result: 'passed' | 'failed' | 'skipped' = 'passed'
  let message = ''
  /** The text of an open `<failure>` without a message. */
  let body: string | undefined

  const suiteName = (): string | undefined => {
    for (let i = open.length - 1; i >= 0; i -= 1) {
      const suite = open[i] as Open
      const name = suite.name === 'testsuite' ? attribute(suite.tag, 'name') : undefined
      if (name) return name
    }
    return undefined
  }
  const addFailure = (name: string, suite: string | undefined): void => {
    failed += 1
    if (failures.length >= failuresMax) return
    failures.push({
      name: short(name),
      ...(suite && suite !== name ? { suite: short(suite) } : {}),
      ...(message ? { message: short(message) } : {}),
    })
  }
  const endCase = (tag: string): void => {
    if (result === 'failed') {
      const suite = attribute(tag, 'classname') ?? attribute(tag, 'file') ?? suiteName()
      addFailure(attribute(tag, 'name') ?? 'Unnamed test', suite)
    } else if (result === 'skipped') skipped += 1
    else passed += 1
  }

  let at = xml.charCodeAt(0) === 0xfeff ? 1 : 0
  for (;;) {
    const next = xml.indexOf('<', at)
    const text = xml.slice(at, next < 0 ? xml.length : next)
    if (body !== undefined) body += decode(text)
    else if (open.length === 0 && text.trim() !== '') return undefined
    if (next < 0) break
    const skipTo = (end: string, from: number): number => {
      const found = xml.indexOf(end, from)
      return found < 0 ? -1 : found + end.length
    }
    if (xml.startsWith('<!--', next)) {
      at = skipTo('-->', next + 4)
    } else if (xml.startsWith('<![CDATA[', next)) {
      at = skipTo(']]>', next + 9)
      if (at > 0 && body !== undefined) body += xml.slice(next + 9, at - 3)
    } else if (xml.startsWith('<?', next)) {
      at = skipTo('?>', next + 2)
    } else if (xml.startsWith('<!', next)) {
      // A DOCTYPE may declare entities; no runner needs one.
      return undefined
    } else if (xml.startsWith('</', next)) {
      at = tagEnd(xml, next)
      const name = xml.slice(next + 2, at - 1).trim()
      const last = open.pop()
      if (at < 0 || last?.name !== name) return undefined
      if (name === 'testcase') endCase(last.tag)
      else if ((name === 'failure' || name === 'error') && body !== undefined) {
        message ||= firstLine(body)
        body = undefined
        if (open.at(-1)?.name === 'testsuite') addFailure(suiteName() ?? 'Test suite', undefined)
      }
    } else {
      at = tagEnd(xml, next)
      if (at < 0) return undefined
      const tag = xml.slice(next, at)
      const name = /^<([^\s/>]+)/u.exec(tag)?.[1]
      if (name === undefined) return undefined
      if (open.length === 0) {
        if (root !== undefined) return undefined
        root = name
      }
      const parent = open.at(-1)?.name
      const alone = tag.endsWith('/>')
      if (name === 'testcase') {
        // googletest lists a disabled test without an element that says so.
        const status = attribute(tag, 'status')
        result = status === 'notrun' || status === 'skipped' ? 'skipped' : 'passed'
        message = ''
        if (alone) endCase(tag)
      } else if (name === 'skipped' && parent === 'testcase') {
        if (result === 'passed') result = 'skipped'
      } else if (
        (name === 'failure' || name === 'error') &&
        (parent === 'testcase' || parent === 'testsuite')
      ) {
        if (parent === 'testcase') result = 'failed'
        else message = ''
        message ||= firstLine(attribute(tag, 'message') ?? '')
        if (alone) {
          if (parent === 'testsuite') addFailure(suiteName() ?? 'Test suite', undefined)
        } else body = ''
      }
      if (!alone) open.push({ name, tag })
    }
    if (at < 0) return undefined
  }
  if (open.length > 0 || (root !== 'testsuites' && root !== 'testsuite')) return undefined
  return { passed, failed, skipped, failures }
}
