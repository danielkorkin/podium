/**
 * A JUNIT XML REPORT, READ FOR ITS TEST CASES (POD-13).
 *
 * Every runner writes its own flavour, so only what they share is read: `<testcase>` with a
 * `<failure>`, `<error>` or `<skipped>` inside. The totals a suite states about itself are not
 * used: some runners count reruns in them, and some leave them out. A suite may also fail outside
 * any test (a file that does not load); that counts as one failure under the suite's name. Totals
 * that state a failure while no case has one are told apart (`stated`): that is no pass.
 *
 * The scan is linear and expands nothing but the five XML entities and character references, so a
 * report cannot make it load or build anything. A report that ends in the middle is refused: it is
 * what a stopped runner leaves behind.
 *
 * THE FILE IS UNTRUSTED: a DOCTYPE, too many cases, too deep a nesting or too long a tag refuses
 * it. Texts are one line of visible characters, and `clean` sees them before they are cut, so no
 * half of a hidden value is left.
 */
import { type IssueTestFailure, TEST_FAILURE_TEXT_MAX } from '@podium/model'
import { spellOutUnseen } from '@podium/protocol/command-status'
import { plainOutput } from './run-lines'

const CASES_MAX = 200_000
const DEPTH_MAX = 64
const TAG_MAX_CHARS = 1024 * 1024
/** Of a failure's text, of which one line is kept. */
const BODY_MAX_CHARS = 64 * 1024

export interface JunitReport {
  readonly passed: number
  readonly failed: number
  readonly skipped: number
  readonly failures: readonly IssueTestFailure[]
  /** A suite's totals state a failure, and no case has one. */
  readonly stated: boolean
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

const firstLine = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '') ?? ''

interface Open {
  readonly name: string
  readonly tag: string
  /** The name of the nearest suite that has one, itself included. */
  readonly suite: string | undefined
}

/** The report's test cases, or `undefined` when the text is not a whole JUnit report. */
export function readJunit(
  xml: string,
  failuresMax: number,
  clean: (text: string) => string = (text) => text,
): JunitReport | undefined {
  const short = (text: string): string => {
    const shown = spellOutUnseen(clean(plainOutput(text)).replace(/\s+/gu, ' ').trim())
    return shown.length <= TEST_FAILURE_TEXT_MAX
      ? shown
      : `${shown.slice(0, TEST_FAILURE_TEXT_MAX - 1)}…`
  }
  let stated = false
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
  const addBody = (text: string): void => {
    if (body !== undefined && body.length < BODY_MAX_CHARS) body += text
  }

  const suiteName = (): string | undefined => open.at(-1)?.suite
  const addFailure = (name: string, suite: string | undefined): void => {
    failed += 1
    if (failures.length >= failuresMax) return
    failures.push({
      name: short(name),
      ...(suite && suite !== name ? { suite: short(suite) } : {}),
      ...(message ? { message: short(message) } : {}),
    })
  }
  /** False: there are too many. */
  const endCase = (tag: string): boolean => {
    if (result === 'failed') {
      const suite = attribute(tag, 'classname') ?? attribute(tag, 'file') ?? suiteName()
      addFailure(attribute(tag, 'name') ?? 'Unnamed test', suite)
    } else if (result === 'skipped') skipped += 1
    else passed += 1
    return passed + failed + skipped <= CASES_MAX
  }

  let at = xml.charCodeAt(0) === 0xfeff ? 1 : 0
  for (;;) {
    const next = xml.indexOf('<', at)
    const text = xml.slice(at, next < 0 ? xml.length : next)
    if (body !== undefined) addBody(decode(text.slice(0, BODY_MAX_CHARS)))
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
      if (at > 0 && body !== undefined)
        addBody(xml.slice(next + 9, Math.min(at - 3, next + 9 + BODY_MAX_CHARS)))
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
      if (name === 'testcase') {
        if (!endCase(last.tag)) return undefined
      } else if ((name === 'failure' || name === 'error') && body !== undefined) {
        message ||= firstLine(body)
        body = undefined
        if (open.at(-1)?.name === 'testsuite') addFailure(suiteName() ?? 'Test suite', undefined)
      }
    } else {
      at = tagEnd(xml, next)
      if (at < 0 || at - next > TAG_MAX_CHARS || open.length >= DEPTH_MAX) return undefined
      const tag = xml.slice(next, at)
      const name = /^<([^\s/>]+)/u.exec(tag)?.[1]
      if (name === undefined) return undefined
      if (open.length === 0) {
        if (root !== undefined) return undefined
        root = name
      }
      const parent = open.at(-1)?.name
      const alone = tag.endsWith('/>')
      if (name === 'testsuite' || name === 'testsuites')
        stated ||= ['failures', 'errors'].some((key) => Number(attribute(tag, key) ?? 0) > 0)
      if (name === 'testcase') {
        // googletest lists a disabled test without an element that says so.
        const status = attribute(tag, 'status')
        result = status === 'notrun' || status === 'skipped' ? 'skipped' : 'passed'
        message = ''
        if (alone && !endCase(tag)) return undefined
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
      if (!alone) {
        const own = name === 'testsuite' ? attribute(tag, 'name') : undefined
        open.push({ name, tag, suite: own ?? open.at(-1)?.suite })
      }
    }
    if (at < 0) return undefined
  }
  if (open.length > 0 || (root !== 'testsuites' && root !== 'testsuite')) return undefined
  return { passed, failed, skipped, failures, stated: stated && failed === 0 }
}
