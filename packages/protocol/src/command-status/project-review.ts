/**
 * WHAT A PERSON READS BEFORE THEY ALLOW A PROJECT'S COMMANDS (POD-18), the same on every client
 * app: all of the content the approval covers, in full, and what it does not cover. Nothing is
 * shortened, and a character that does not show is written out, so what is read is what runs.
 */
import type {
  ProjectCommand,
  ProjectCommands,
  ProjectCommandsReview,
  ProjectScript,
} from '../project-commands'

export interface ReviewSection {
  readonly title: string
  readonly note?: string
  readonly lines: readonly string[]
}

/** What the approval cannot promise. Shown with every review. */
export const APPROVAL_LIMITS =
  'Your approval covers exactly what is listed here. A command can start other code that is not listed, such as package scripts and the install scripts of dependencies, and that code can change without asking you again. The commands run with the full access of the machine’s Podium account.'

/** Ranges of characters that show as nothing, as a plain space, or that reorder the text. */
const UNSEEN: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0xa0],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xd800, 0xf8ff],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffd],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0x10ffff],
]

/** `text` with every character a person would not see, or would misread as a space, spelled out. */
export function spellOutUnseen(text: string): string {
  let out = ''
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    out += UNSEEN.some(([from, to]) => code >= from && code <= to)
      ? `⟨U+${code.toString(16).toUpperCase().padStart(4, '0')}⟩`
      : char
  }
  return out
}

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((line, index) => line === b[index])

/** One command: once when both systems run the same, else each system under its name. */
function commandSections(title: string, command: ProjectCommand, note?: string): ReviewSection[] {
  const section = (name: string, lines: readonly string[]): ReviewSection => ({
    title: name,
    ...(note ? { note } : {}),
    lines: lines.map(spellOutUnseen),
  })
  if (same(command.posix, command.windows)) return [section(title, command.posix)]
  return [
    ...(command.posix.length > 0 ? [section(`${title} (macOS and Linux)`, command.posix)] : []),
    ...(command.windows.length > 0 ? [section(`${title} (Windows)`, command.windows)] : []),
  ]
}

const seconds = (value: number): string =>
  value % 60 === 0 ? `${value / 60} min` : `${value} seconds`

function definitionSections(commands: ProjectCommands): ReviewSection[] {
  const { copy, setup, run, test, teardown } = commands
  return [
    ...(copy.length > 0
      ? [
          {
            title: 'Files copied from the main checkout',
            note: 'Into each new worktree. A file already there is kept.',
            lines: copy.map(spellOutUnseen),
          },
        ]
      : []),
    ...(setup
      ? commandSections(
          'Setup',
          setup,
          `In each new worktree, for at most ${seconds(commands.setupTimeoutSeconds)}.`,
        )
      : []),
    ...(run ? commandSections('Run', run, 'When someone starts the app.') : []),
    ...(test
      ? commandSections(
          'Test',
          test,
          test.results.length > 0
            ? `When someone runs the tests. Results are read from ${test.results.map(spellOutUnseen).join(', ')}.`
            : 'When someone runs the tests.',
        )
      : []),
    ...(teardown
      ? commandSections(
          'Teardown',
          teardown,
          `Before a worktree is removed, for at most ${seconds(commands.teardownTimeoutSeconds)}.`,
        )
      : []),
  ]
}

const scriptLine = (script: ProjectScript): string =>
  `${spellOutUnseen(script.path)}  sha256 ${script.sha256}`

/** The files that took back an approval of the same commands, for a person; none is empty. */
export const changedScriptLines = (review: Pick<ProjectCommandsReview, 'changed'>): string[] =>
  (review.changed ?? []).map(({ path, change }) => `${spellOutUnseen(path)}  ${change}`)

/** Everything an approval of `review` covers, section by section, and the keys that do nothing. */
export function reviewSections(review: ProjectCommandsReview): ReviewSection[] {
  const changed = changedScriptLines(review)
  return [
    ...(changed.length > 0
      ? [
          {
            title: 'Why you are asked again',
            note: 'You allowed these commands before. These files that they name are different now.',
            lines: changed,
          },
        ]
      : []),
    ...definitionSections(review.commands),
    ...(review.scripts.length > 0
      ? [
          {
            title: 'Scripts these commands name',
            note: 'Their present contents are covered: a change to one asks you again. Read them in the worktree.',
            lines: review.scripts.map(scriptLine),
          },
        ]
      : []),
    ...(review.ignored?.length
      ? [
          {
            title: 'Settings this version does not know',
            note: 'They do nothing.',
            lines: review.ignored.map(spellOutUnseen),
          },
        ]
      : []),
  ]
}

/** The review a waiting `worktree.setup` record carries, when it has one to approve. */
export function reviewToApprove(record: {
  readonly errorCode: string | undefined
  readonly result: unknown
}): ProjectCommandsReview | undefined {
  if (record.errorCode !== 'needs-approval') return undefined
  return (record.result as { review?: ProjectCommandsReview } | null | undefined)?.review
}
