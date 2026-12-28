/**
 * A PROJECT'S OWN COMMANDS (POD-18): `.podium/project.json`, committed with the repository, with
 * one person's overrides from Podium settings laid over it. It names the files a new worktree gets
 * from the main checkout, and the commands that set it up, run the app, test it and tear it down.
 *
 * NOTHING HERE RUNS WITHOUT A PERSON'S APPROVAL of the exact content. The daemon reads the file in
 * the worktree, builds the effective definition, and compares the hash of
 * {@link approvalContent} with the hashes the person approved. The guide is
 * `docs/project-commands.md`.
 *
 * This file does no hashing and touches no disk: the web app parses overrides with it too.
 */
import { boundedArray } from '@podium/model'
import { z } from 'zod'

/** The committed file, from the root of a checkout. */
export const PROJECT_COMMANDS_FILE = '.podium/project.json'
/** The largest file that is read: its commands travel whole in a result, to be reviewed. */
export const PROJECT_COMMANDS_FILE_MAX_BYTES = 16 * 1024
/** The newest `version` this build reads. */
export const PROJECT_COMMANDS_VERSION = 1

export const SETUP_TIMEOUT_DEFAULT_SECONDS = 600
export const SETUP_TIMEOUT_MAX_SECONDS = 3600
export const TEARDOWN_TIMEOUT_DEFAULT_SECONDS = 120
export const TEARDOWN_TIMEOUT_MAX_SECONDS = 600

const LINES_MAX = 20

/** One shell line. No NUL: no shell takes one. */
const Line = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((line) => !line.includes('\0'), 'must not contain a NUL character')
const Lines = z.union([Line, z.array(Line).min(1).max(LINES_MAX)])
const PerSystem = z
  .object({ posix: Lines.optional(), windows: Lines.optional() })
  .refine((command) => command.posix !== undefined || command.windows !== undefined, {
    message: 'needs "posix" or "windows"',
  })

/** A command as it is written: a line, lines run in order, or either per operating system. */
export const ProjectCommandInput = z.union([Lines, PerSystem])
export type ProjectCommandInput = z.infer<typeof ProjectCommandInput>

/** Whether `path` stays inside a checkout: relative, no `..`, no drive, not in `.git`. */
export function isCheckoutRelativePath(path: string): boolean {
  if (path === '' || path.includes('\0') || /^[\\/]/u.test(path) || path.includes(':')) return false
  const parts = path.split(/[\\/]/u)
  return parts.every(
    (part) => part !== '' && part !== '.' && part !== '..' && !/^\.git$/iu.test(part),
  )
}

const CheckoutPath = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine(isCheckoutRelativePath, 'must be a relative path inside the checkout')

const TestInput = z.union([
  z.object({
    command: ProjectCommandInput,
    /** Result files: many runners write one per package. */
    results: z.union([CheckoutPath, z.array(CheckoutPath).min(1).max(50)]).optional(),
  }),
  ProjectCommandInput,
])

const FIELDS = {
  copy: z.array(CheckoutPath).max(50).optional(),
  setup: ProjectCommandInput.optional(),
  run: ProjectCommandInput.optional(),
  test: TestInput.optional(),
  teardown: ProjectCommandInput.optional(),
  setupTimeoutSeconds: z.number().int().min(1).max(SETUP_TIMEOUT_MAX_SECONDS).optional(),
  teardownTimeoutSeconds: z.number().int().min(1).max(TEARDOWN_TIMEOUT_MAX_SECONDS).optional(),
} as const

/** One person's overrides: the file's shape without `version`. A field set replaces the file's. */
export const ProjectCommandsOverrides = z.object(FIELDS).strict()
export type ProjectCommandsOverrides = z.infer<typeof ProjectCommandsOverrides>

const ProjectCommandsFile = z.object({
  version: z.literal(PROJECT_COMMANDS_VERSION),
  ...FIELDS,
})
type ProjectCommandsFile = z.infer<typeof ProjectCommandsFile>

/** A command, as lines per operating system; a system with no lines does not have the command. */
export const ProjectCommand = z.object({
  posix: boundedArray(z.string().max(2000), LINES_MAX),
  windows: boundedArray(z.string().max(2000), LINES_MAX),
})
export type ProjectCommand = z.infer<typeof ProjectCommand>

/** The effective definition: the file with one person's overrides laid over it. */
export const ProjectCommands = z.object({
  copy: boundedArray(z.string().max(1024), 50),
  setup: ProjectCommand.optional(),
  run: ProjectCommand.optional(),
  test: ProjectCommand.extend({ results: boundedArray(z.string().max(1024), 50) }).optional(),
  teardown: ProjectCommand.optional(),
  setupTimeoutSeconds: z.number().int(),
  teardownTimeoutSeconds: z.number().int(),
})
export type ProjectCommands = z.infer<typeof ProjectCommands>

const PROJECT_COMMANDS_KEYS: ReadonlySet<string> = new Set(['version', ...Object.keys(FIELDS)])

export type ProjectCommandsFileRead =
  | { readonly ok: true; readonly file: ProjectCommandsFile; readonly ignored: readonly string[] }
  | { readonly ok: false; readonly error: string }

const problem = (error: z.ZodError): string => {
  const issue = error.issues[0]
  if (!issue) return 'it does not have the expected shape'
  const at = issue.path.join('.')
  // A command may be written in several forms; zod's "Invalid input" says nothing about them.
  const text =
    issue.code === 'invalid_union'
      ? 'must be a command, a list of commands, or one per system ("posix", "windows")'
      : issue.message
  return at ? `"${at}" ${text}` : text
}

/** Read the committed file's text. Keys this build does not know do nothing, and are named. */
export function parseProjectCommandsFile(text: string): ProjectCommandsFileRead {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, error: 'it is not valid JSON' }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'it must hold one JSON object' }
  }
  const { version } = value as { version?: unknown }
  if (typeof version === 'number' && version > PROJECT_COMMANDS_VERSION) {
    return {
      ok: false,
      error: `it has version ${version}, which this Podium does not know. Update Podium on this machine`,
    }
  }
  const parsed = ProjectCommandsFile.safeParse(value)
  if (!parsed.success) return { ok: false, error: problem(parsed.error) }
  return {
    ok: true,
    file: parsed.data,
    ignored: Object.keys(value)
      .filter((key) => !PROJECT_COMMANDS_KEYS.has(key))
      .sort()
      .slice(0, 20)
      .map((key) => key.slice(0, 100)),
  }
}

const lines = (input: z.infer<typeof Lines> | undefined): string[] =>
  input === undefined ? [] : typeof input === 'string' ? [input] : [...input]

function commandOf(input: ProjectCommandInput): ProjectCommand {
  if (typeof input === 'string' || Array.isArray(input)) {
    return { posix: lines(input), windows: lines(input) }
  }
  return { posix: lines(input.posix), windows: lines(input.windows) }
}

/** The effective definition of a file and a person's overrides; either may be absent. */
export function effectiveProjectCommands(
  file: ProjectCommandsOverrides | undefined,
  overrides: ProjectCommandsOverrides | undefined,
): ProjectCommands {
  const set = Object.fromEntries(
    Object.entries(overrides ?? {}).filter(([, value]) => value !== undefined),
  ) as ProjectCommandsOverrides
  const from = { ...file, ...set }
  const test = from.test
  return {
    copy: [...new Set((from.copy ?? []).map((path) => path.replaceAll('\\', '/')))],
    ...(from.setup !== undefined ? { setup: commandOf(from.setup) } : {}),
    ...(from.run !== undefined ? { run: commandOf(from.run) } : {}),
    ...(test !== undefined
      ? {
          test:
            typeof test === 'object' && 'command' in test
              ? {
                  ...commandOf(test.command),
                  results: test.results === undefined ? [] : [test.results].flat(),
                }
              : { ...commandOf(test), results: [] },
        }
      : {}),
    ...(from.teardown !== undefined ? { teardown: commandOf(from.teardown) } : {}),
    setupTimeoutSeconds: from.setupTimeoutSeconds ?? SETUP_TIMEOUT_DEFAULT_SECONDS,
    teardownTimeoutSeconds: from.teardownTimeoutSeconds ?? TEARDOWN_TIMEOUT_DEFAULT_SECONDS,
  }
}

/** Whether the definition holds nothing that could run or be copied. */
export const isEmptyProjectCommands = (commands: ProjectCommands): boolean =>
  commands.copy.length === 0 &&
  !commands.setup &&
  !commands.run &&
  !commands.test &&
  !commands.teardown

/** A repository file a command names directly, by its content. */
export const ProjectScript = z.object({
  path: z.string().max(1024),
  sha256: z
    .string()
    .max(64)
    .regex(/^[0-9a-f]{64}$/u),
})
export type ProjectScript = z.infer<typeof ProjectScript>

/** Object keys in order, so equal content is equal text on every machine. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => [key, canonical(entry)]),
  )
}

/** The text whose SHA-256 a person approves: the definition, and the scripts it names. */
export function approvalContent(
  commands: ProjectCommands,
  scripts: readonly ProjectScript[],
): string {
  return JSON.stringify(
    canonical({
      format: 1,
      commands,
      scripts: [...scripts].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    }),
  )
}

/** The text of a definition alone, without its scripts: equal text, equal definition. */
export const definitionContent = (commands: ProjectCommands): string =>
  JSON.stringify(canonical(commands))

/** A SHA-256 a person approved, in hex. */
export const ApprovalHash = z
  .string()
  .max(64)
  .regex(/^[0-9a-f]{64}$/u)
/**
 * The most approvals kept for one person and project, the newest. Every approval stays, so
 * branches with different commands do not ask again; the bound only keeps a command body small.
 */
export const PROJECT_APPROVALS_MAX = 200
/** The largest overrides one person may save for a project, as JSON. */
export const PROJECT_OVERRIDES_MAX_BYTES = 8 * 1024

/** The newest approvals whose scripts travel too, and the most JSON they may add to a command. */
export const PROJECT_APPROVED_SCRIPTS_MAX = 10
export const PROJECT_APPROVED_SCRIPTS_MAX_BYTES = 32 * 1024

/** The scripts an approval covered. It only explains a lost approval; the hash alone allows. */
export const ApprovedScripts = z.object({
  /** The SHA-256 of {@link definitionContent}. */
  definition: ApprovalHash,
  scripts: z.array(ProjectScript).max(50),
})
export type ApprovedScripts = z.infer<typeof ApprovedScripts>

/**
 * What the server sends the machine about one person and project: the hashes they approved and
 * their overrides. The machine decides with it; it never sends an approval back.
 */
export const ProjectCommandsGrant = z.object({
  approved: z.array(ApprovalHash).max(PROJECT_APPROVALS_MAX),
  scripts: z.array(ApprovedScripts).max(PROJECT_APPROVED_SCRIPTS_MAX).optional(),
  overrides: ProjectCommandsOverrides.optional(),
})
export type ProjectCommandsGrant = z.infer<typeof ProjectCommandsGrant>

/** What a person is shown to approve, as the machine read it. */
export const ProjectCommandsReview = z.object({
  hash: ApprovalHash,
  commands: ProjectCommands,
  scripts: boundedArray(ProjectScript, 50),
  /** The same definition was approved before: the scripts that differ from then. */
  changed: boundedArray(
    z.object({ path: z.string().max(1024), change: z.enum(['new', 'changed', 'gone']) }),
    100,
  ).optional(),
  /** Keys of the file this build does not know: they do nothing. */
  ignored: boundedArray(z.string().max(100), 20).optional(),
  /** The person's overrides changed the definition. */
  overridden: z.boolean().optional(),
})
export type ProjectCommandsReview = z.infer<typeof ProjectCommandsReview>
