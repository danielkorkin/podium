/**
 * WHICH SHELL COMMANDS ARE ORDINARY (POD-248): those Podium can read in full (`shell-words.ts`) and
 * whose every part is in the short list below. Every other command counts as hard to undo: the cost
 * of not knowing one is a look by the overseer.
 *
 * TO KEEP IT EASY TO BELIEVE
 * - A program is here only with the options it may have, each in its one spelling. An option that is
 *   not named, shortened or written together with its value makes the command hard to undo.
 * - A program with a language of its own (awk, most of sed) is not here at all, and neither is one
 *   that agents rarely ask for. Do not add a case for a clever use: take the program out.
 * - What is written stays in the session's folder or the temporary one; what builds and tests gets
 *   its paths from the session's folder alone; no path leads to a secret (`paths.ts`).
 * - One command does not both write a file and run the project's code.
 *
 * WHAT THIS CANNOT KNOW: a symlink in the folder that leads out of it, and what the project's own
 * scripts and tests do. Whoever may edit the project's code may run it.
 */
import { podiumReach } from '@podium/model'
import { isInside, isOrdinaryWrite, isSecretPath, resolvePath } from './paths'
import { readShell, type SimpleCommand, type Word } from './shell-words'

interface Place {
  readonly folder: string
  /** Where the command may stand: the folder, and where its one `cd` leads, which may fail. */
  readonly at: readonly string[]
}

/** What a part does, or false when it is not known to be harmless. */
type Effect = 'looks' | 'writes' | 'runs' | false
type Rule = (args: readonly Word[], place: Place) => Effect
type Check = (word: Word, place: Place) => boolean

// ---------------------------------------------------------------------------
// Words and paths
// ---------------------------------------------------------------------------

const CODE =
  '(?:[cm]?[jt]sx?|md|mdx|css|scss|html|vue|svelte|py|go|rs|rb|java|kt|swift|cs?|cc|cpp|hpp|h|sh|sql|graphql|proto)'
/** `src/*.ts` and `packages/*\/package.json`: the ending, or the name, says what it finds. */
const isOpenPattern = (text: string): boolean =>
  /^[\w.][\w./*-]*$/.test(text) &&
  !/\.\.|(?:^|\/)\.[^/]*\*/.test(text) &&
  (new RegExp(`\\*\\.${CODE}$`).test(text) || !/[^/]*\*[^/]*$/.test(text))

const isPattern = (text: string): boolean => /[*?[\]]/.test(text)
/** Letters beyond ASCII can look like others, or be them on some disks. */
const isPlain = (text: string): boolean => /^[ -~]+$/.test(text)

/** A path that may be read. */
const reads: Check = ({ text, glob }, { folder, at }) =>
  isPlain(text) &&
  (!glob || isOpenPattern(text)) &&
  at.every((from) => !isSecretPath(text, folder, from))

/** A path that may be written. */
const writes: Check = ({ text }, { folder, at }) =>
  isPlain(text) && !isPattern(text) && at.every((from) => isOrdinaryWrite(text, folder, from))

const isRoot = (path: string, folder: string, from: string): boolean =>
  resolvePath(path, from) === resolvePath(folder, '/')
const isFolder: Check = ({ text }, { folder, at }) => at.every((from) => isRoot(text, folder, from))

/** A path in the project, for a program that may look through it, change it or run it. */
const inProject: Check = (word, place) =>
  reads(word, place) &&
  (!isPattern(word.text) || isOpenPattern(word.text)) &&
  place.at.every(
    (from) =>
      isInside(word.text, place.folder, from) &&
      (isRoot(word.text, place.folder, from) ||
        isOrdinaryWrite(word.text.replace(/\*/g, 'x'), place.folder, from)),
  )

const text: Check = ({ text }) => !text.startsWith('-')
const count: Check = ({ text }) => /^\d+$/.test(text)
const matching =
  (pattern: RegExp): Check =>
  ({ text }) =>
    pattern.test(text)

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

interface Options {
  /** Letters without a value; several may stand together: `-la`. */
  readonly letters?: string
  /** Words without a value, as they are written. */
  readonly words?: string
  /** Options with a value, and what it may be: `-n 5`, `--name x`, `--name=x`. */
  readonly values?: Readonly<Record<string, Check>>
  /** `-20` is a number of lines. */
  readonly number?: boolean
}

/** The arguments that are no options, or undefined when an option is not one of these. */
function namesIn(
  args: readonly Word[],
  { letters = '', words = '', values = {}, number }: Options,
  place: Place,
): readonly Word[] | undefined {
  const names: Word[] = []
  for (let n = 0; n < args.length; n += 1) {
    const word = args[n] as Word
    if (word.text === '--') {
      const rest = args.slice(n + 1)
      return rest.some(({ text }) => text.startsWith('-')) ? undefined : [...names, ...rest]
    }
    if (!word.text.startsWith('-') || word.text === '-') {
      names.push(word)
      continue
    }
    // An option is no pattern, but `--include=*.ts` is often written like this.
    if (word.glob && !word.text.startsWith('--include=')) return undefined
    if (words.split(' ').includes(word.text) || (number && /^-\d+$/.test(word.text))) continue
    // `-A3` is `-A 3`, for numbers only.
    const [, option = '', given] =
      /^(--[a-z][\w-]*)=([\s\S]*)$/i.exec(word.text) ??
      /^(-[A-Za-z])(\d+)$/.exec(word.text) ??
      /^([\s\S]*)$/.exec(word.text) ??
      []
    const check = Object.hasOwn(values, option) ? values[option] : undefined
    if (check) {
      if (given !== undefined && !option.startsWith('--') && check !== count) return undefined
      if (given === undefined) n += 1
      const value = given === undefined ? args[n] : { text: given, glob: false }
      if (!value || value.glob || /^-./.test(value.text) || !check(value, place)) return undefined
      continue
    }
    if (!/^-[A-Za-z]+$/.test(word.text)) return undefined
    if (![...word.text.slice(1)].every((letter) => letters.includes(letter))) return undefined
  }
  return names
}

/** A program with these options, whose names must each pass the check. */
const known =
  (effect: Exclude<Effect, false>, options: Options, check: Check, most = 99): Rule =>
  (args, place) => {
    const names = namesIn(args, options, place)
    return names !== undefined && names.length <= most && names.every((word) => check(word, place))
      ? effect
      : false
  }
const none: Check = () => false

/** A program with exactly these arguments. */
const only =
  (pattern: RegExp): Rule =>
  (args) =>
    args.every(({ glob }) => !glob) &&
    pattern.test(args.map(({ text }) => text).join(' ')) &&
    'looks'

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** Folders that hold code. In others a search through hidden files finds a `.env`. */
const CODE_FOLDER = /(?:^|\/)(?:src|lib|tests?|docs|scripts|components)(?:\/|$)/
const ofCode: Check = (word, place) =>
  matching(new RegExp(`^(?:!.*|[\\w./*-]*\\*\\.${CODE})$`))(word, place)

const SEARCH = { '-A': count, '-B': count, '-C': count, '-m': count, '-e': text }

/** What a search looks for comes first, unless `-e` gave it. */
const search =
  (
    options: Options,
    place: (names: readonly Word[], args: readonly Word[], at: Place) => boolean,
  ) =>
  (args: readonly Word[], at: Place): Effect => {
    const names = namesIn(args, options, at)
    const isGiven = args.some(({ text }) => text === '-e' || text === '--files')
    if (names === undefined || (!isGiven && (names[0]?.glob ?? true))) return false
    return place(isGiven ? names : names.slice(1), args, at) && 'looks'
  }

const grep: Rule = (args, place) =>
  search(
    { letters: 'rnilLcvowEFhHsq', values: { ...SEARCH, '--include': ofCode } },
    (places, args, at) => {
      if (!args.some(({ text }) => /^-[A-Za-z]*r/.test(text)))
        return places.every((it) => reads(it, at))
      // Every one of them, or the last would open what the first closes.
      const included = args.filter(({ text }) => /^--include(?:=|$)/.test(text))
      return (
        places.every((it) => inProject(it, at)) &&
        (included.length > 0 ||
          (places.length > 0 &&
            places.every(({ text }) => !/^\/|\.\./.test(text) && CODE_FOLDER.test(text))))
      )
    },
  )(args, place)

/** It leaves out hidden files and what git ignores. */
const rg: Rule = (args, place) =>
  search(
    {
      letters: 'nilcwFSvoUN',
      words: '--files',
      values: { ...SEARCH, '-g': ofCode, '--glob': ofCode, '-t': matching(/^\w+$/) },
    },
    (places, _, at) => places.every((it) => inProject(it, at)),
  )(args, place)

/** `cp` and `mv` of one file to one place. Into a folder it keeps its own last name. */
const put =
  (from: Check): Rule =>
  (args, place) => {
    const [source, target, more] = args
    if (!source || !target || more || args.some(({ text }) => text.startsWith('-'))) return false
    const name = source.text.split('/').at(-1) as string
    return (
      !source.glob &&
      !/^\.{0,2}$/.test(name) &&
      from(source, place) &&
      (writes(target, place) || isFolder(target, place)) &&
      writes({ ...target, text: `${target.text}/${name}` }, place) &&
      'writes'
    )
  }

/** `mkdir` and `touch` put nothing into a file. */
const makes = (options: Options): Rule => known('looks', options, writes)

const LINES = /^\d+(?:,(?:\d+|\$))?p$/
const sed: Rule = ([quiet, lines, file, more], place) =>
  quiet?.text === '-n' &&
  LINES.test(lines?.text ?? '') &&
  !more &&
  (!file || (!file.text.startsWith('-') && reads(file, place))) &&
  'looks'

/** The name of a field, a list, or their keys: not the whole language. */
const FIELDS = /^\.[\w.[\]-]*(?: ?\| ?(?:keys|length|\.[\w.[\]-]*))*$/
const jq: Rule = (args, place) => {
  const [filter, ...files] = namesIn(args, { letters: 'rces' }, place) ?? []
  if (!filter || filter.glob || !FIELDS.test(filter.text)) return false
  return files.every((it) => reads(it, place)) && 'looks'
}

const test: Rule = ([operator, path, more], place) =>
  /^-[defs]$/.test(operator?.text ?? '') && path && !more && reads(path, place) ? 'looks' : false

/** One look at a server on this machine. Other addresses are for the agent's own web tools. */
const LOCAL = /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[\w./?=&%+:,-]*)?$/
const curl: Rule = (args, place) =>
  known(
    'looks',
    {
      letters: 'sSfiI',
      values: {
        '-m': count,
        '--max-time': count,
        '-o': matching(/^\/dev\/null$/),
        '-w': matching(/^%\{http_code\}(?:\\n)?$/),
      },
    },
    matching(LOCAL),
    1,
  )(args, place)

// ---------------------------------------------------------------------------
// git and gh
// ---------------------------------------------------------------------------

/** A commit, a branch, a file, or `commit:file`. A path outside makes `git diff` compare any two. */
const gitName: Check = (word, place) =>
  /^[\w./@~:+-]+$/.test(word.text) &&
  !word.text.startsWith('-') &&
  word.text
    .split(':')
    .every(
      (part) =>
        part === '' ||
        (reads({ ...word, text: part }, place) &&
          place.at.every((from) => isInside(part, place.folder, from))),
    )

const HISTORY: Options = {
  letters: 'pwsb',
  words:
    '--stat --shortstat --numstat --oneline --name-only --name-status --cached --staged --graph --all --decorate --no-decorate --merges --no-merges --follow --reverse --no-color --first-parent',
  values: {
    '-n': count,
    '-U': count,
    '--max-count': count,
    '--format': text,
    '--pretty': text,
    '--since': text,
    '--until': text,
    '--author': text,
    '--grep': text,
    '--diff-filter': matching(/^\w+$/),
  },
  number: true,
}
const history: Rule = (args, place) => known('looks', HISTORY, gitName)(args, place)
const BRANCH = /^\w[\w./-]*$/

const commit: Rule = (args, place) => {
  const names = namesIn(
    args,
    {
      letters: 'aqv',
      words: '-am --amend --no-edit --allow-empty',
      values: { '-m': text, '--message': text, '--trailer': text, '-F': matching(/^-$/) },
    },
    place,
  )
  // `-am` takes the message that stands behind it.
  const [message, ...more] = names ?? []
  const joined = args.some(({ text }) => text === '-am')
  return names && more.length === 0 && (message !== undefined) === joined ? 'runs' : false
}

const GIT: Readonly<Record<string, Rule>> = {
  log: history,
  show: history,
  diff: history,
  status: known('looks', { letters: 'sb', words: '--short --branch --porcelain' }, gitName),
  blame: known('looks', {}, gitName),
  branch: known('looks', { letters: 'arv', words: '--all --list --show-current' }, none),
  'rev-parse': known(
    'looks',
    { words: '--short --abbrev-ref --verify --show-toplevel --git-dir --is-inside-work-tree' },
    gitName,
  ),
  'merge-base': known('looks', {}, gitName),
  'rev-list': known('looks', { words: '--count' }, gitName),
  'ls-files': known(
    'looks',
    { letters: 'mo', words: '--modified --others --exclude-standard' },
    gitName,
  ),
  stash: only(/^list$/),
  worktree: only(/^list$/),
  add: known('looks', { letters: 'Au', words: '--all' }, inProject),
  commit,
  // From where it stands: another branch would bring its own settings for agents.
  switch: known('looks', { values: { '-c': matching(BRANCH) } }, none),
  checkout: known('looks', { values: { '-b': matching(BRANCH) } }, none),
  // By the usual names: another could be a folder.
  fetch: only(/^(?:(?:origin|upstream)(?: \w[\w./-]*)?)?$/),
}

/** Only where the session works: another folder could be made to look like a repository. */
const git: Rule = ([command, ...args], place) =>
  command !== undefined &&
  isFolder({ text: '.', glob: false }, place) &&
  Object.hasOwn(GIT, command.text) &&
  (GIT[command.text] as Rule)(args, place)

const gh: Rule = ([subject, verb, ...args], place) =>
  /^(?:pr|issue|run|repo)$/.test(subject?.text ?? '') &&
  /^(?:view|list|status|checks|diff)$/.test(verb?.text ?? '') &&
  known(
    'looks',
    {
      words: '--comments --log-failed',
      values: {
        '--json': matching(/^[\w,]+$/),
        '--limit': count,
        '-L': count,
        '--state': matching(/^\w+$/),
      },
    },
    matching(/^\w[\w/-]*$/),
  )(args, place)

// ---------------------------------------------------------------------------
// Building and testing
// ---------------------------------------------------------------------------

/** What a project calls these steps, alone or as `test:file`. `bun run` takes any other name for a
 *  program of the machine, and `npm run env` shows the environment. */
const STEPS = '(?:tests?|build|lint|type-?check|types?|check|format|fmt|coverage|verify|e2e|unit)'
const STEP = new RegExp(`^${STEPS}$`)
const SCRIPT = new RegExp(`^${STEPS}(?::[\\w:.-]+)?$`)

/** Options that projects' scripts and the tools behind them share. */
const TOOL: Options = {
  letters: 'biu',
  words:
    '--run --coverage --fix --write --check --noEmit --build --verbose --silent --quiet --watch=false --runInBand --cache',
  values: {
    '-t': text,
    '--testNamePattern': text,
    '-p': inProject,
    '--project': inProject,
    '--filter': inProject,
    '--reporter': matching(/^[a-z]+$/),
    '--max-warnings': count,
    '--bail': count,
  },
}
/** `@file` would bring more options. */
const isFile: Check = (word, place) => !word.text.startsWith('@') && inProject(word, place)
const tool: Rule = (args, place) => known('runs', TOOL, isFile)(args, place)
const JS_TOOLS = 'tsc vitest jest eslint prettier biome'.split(' ')

const turbo: Rule = ([verb, ...args], place) =>
  verb?.text === 'run' &&
  known('runs', { values: { '--filter': inProject } }, matching(SCRIPT))(args, place)

/** What each may have before the step: its own options that take a path or a package's name. */
const MANAGERS = {
  npm: { before: ['--prefix', '--workspace', '-w'], after: ['--prefix', '--workspace', '-w'] },
  pnpm: { before: ['-C', '--filter', '-F'], after: [] },
  yarn: { before: ['--cwd'], after: [] },
  bun: { before: ['--cwd', '--filter'], after: ['--cwd', '--filter'] },
} satisfies Record<string, { before: string[]; after: string[] }>

const packages =
  (manager: { before: string[]; after: string[] }): Rule =>
  (args, place) => {
    let n = 0
    const skipOptions = (known: readonly string[]): boolean => {
      for (; args[n]?.text.startsWith('-'); n += 1) {
        const option = args[n]?.text as string
        if (option === '--silent') continue
        const value = args[n + 1]
        if (!known.includes(option) || !value || value.text.startsWith('-')) return false
        if (!inProject(value, place)) return false
        n += 1
      }
      return true
    }
    if (!skipOptions(manager.before)) return false
    const verb = args[n]?.text ?? ''
    n += 1
    if (/^(?:install|ci)$/.test(verb))
      // With a name it brings in something new.
      return known(
        'runs',
        { words: '--frozen-lockfile --ignore-scripts' },
        none,
      )(args.slice(n), place)
    if (verb === 'run') {
      if (!skipOptions(manager.after)) return false
      if (!SCRIPT.test(args[n]?.text ?? '') || args[n]?.glob) return false
      n += 1
    } else if (!/^(?:test|build|lint|typecheck|format)$/.test(verb)) return false
    const rest = args.slice(n)
    // What stands behind `--` is the script's, and it may have options of its own.
    const own = rest.findIndex(({ text }) => text === '--')
    return tool(own === -1 ? rest : rest.toSpliced(own, 1), place)
  }

const runsTool: Rule = ([name, ...args], place) =>
  name?.text === 'turbo'
    ? turbo(args, place)
    : JS_TOOLS.includes(name?.text ?? '') && tool(args, place)

const pytest: Rule = (args, place) =>
  known(
    'runs',
    { letters: 'qxvs', values: { '-k': text, '--tb': matching(/^[a-z]+$/) } },
    // `tests/a.py::name` is one test of that file.
    (word, place) => isFile({ ...word, text: word.text.replace(/(?:::\w+)+$/, '') }, place),
  )(args, place)

const verbs =
  (pattern: RegExp, rule: Rule): Rule =>
  ([verb, ...args], place) =>
    pattern.test(verb?.text ?? '') && rule(args, place)

const cargo: Rule = (args, place) =>
  verbs(
    /^(?:build|check|test|clippy|fmt)$/,
    known(
      'runs',
      {
        words: '--release --all --workspace --all-targets --all-features --lib --quiet --check',
        values: { '-p': inProject },
      },
      inProject,
    ),
  )(args, place)
const go: Rule = (args, place) =>
  verbs(
    /^(?:build|test|vet|fmt)$/,
    known(
      'runs',
      { words: '-v -race -short', values: { '-run': text, '-count': count } },
      // Without the dot it is a module's address.
      (word, place) =>
        word.text.startsWith('.') &&
        inProject({ ...word, text: word.text.replace(/\/\.\.\.$/, '') }, place),
    ),
  )(args, place)

// ---------------------------------------------------------------------------
// podium
// ---------------------------------------------------------------------------

const SHARED_FILE = new RegExp(
  `\\.(?:${CODE}|png|jpe?g|gif|webp|svg|pdf|txt|log|json|csv|ya?ml|toml|patch|diff|mp4|webm|mov)$`,
  'i',
)
const PICTURE_FOLDER = /(?:^|\/)(?:shots|screenshots|images|pictures|mockups|evidence)(?:\/|$)/

/** What may be put on a task: one file, known by its ending; or a folder of code or pictures below
 *  the project. Of any other folder all goes along, a `.env` and `.git` too. */
const shares: Check = (word, place) => {
  if (word.glob || !reads(word, place)) return false
  if (word.text === '-' || SHARED_FILE.test(word.text)) return true
  return place.at.every((from) => {
    if (!isInside(word.text, place.folder, from)) return false
    const rest = resolvePath(word.text, from).slice(resolvePath(place.folder, '/').length + 1)
    return !/(?:^|\/)\./.test(rest) && (CODE_FOLDER.test(rest) || PICTURE_FOLDER.test(rest))
  })
}

/** The server checks what a session may do with tasks and sessions. `--out` would write a file of
 *  this machine, and a monitor's `--run` a command: neither is here. */
const podium: Rule = (args, place) => {
  if (!/^(?:work|read)$/.test(podiumReach(args.map(({ text }) => text)))) return false
  const said = Object.fromEntries(
    'title description brief body message text label status stage state set reason comment content name id to type parent done option why item session issue for note subject priority limit since on where every until'
      .split(' ')
      .map((name) => [`--${name}`, text]),
  )
  return known(
    'looks',
    {
      words:
        '--json --outside-scope --expect-response --expect-reply --claim --help --idle --stuck --working --once',
      values: { ...said, '--add': shares, '--file': reads },
    },
    (word) => !word.glob && !isSecretPath(word.text, place.folder),
  )(args, place)
}

// ---------------------------------------------------------------------------
// All of them
// ---------------------------------------------------------------------------

const PROGRAMS: Readonly<Record<string, Rule>> = {
  ls: known('looks', { letters: 'laAhtrS1dFR' }, reads),
  cat: known('looks', { letters: 'n' }, reads),
  head: known('looks', { values: { '-n': count, '-c': count }, number: true }, reads),
  tail: known('looks', { values: { '-n': count, '-c': count }, number: true }, reads),
  wc: known('looks', { letters: 'lwcm' }, reads),
  du: known('looks', { letters: 'sh', values: { '-d': count } }, reads),
  grep,
  rg,
  find: known(
    'looks',
    {
      words: '-not -o -print',
      values: {
        '-name': text,
        '-iname': text,
        '-path': text,
        '-type': matching(/^[fdl]$/),
        '-maxdepth': count,
        '-mindepth': count,
      },
    },
    reads,
  ),
  sed,
  jq,
  // Behind a pipe: the second name of `uniq` is a file it writes.
  sort: known('looks', { letters: 'nru', values: { '-k': matching(/^[\d,.nr]+$/) } }, none),
  uniq: known('looks', { letters: 'c' }, none),
  cut: only(/^-d ?. -f ?[\d,-]+$/),

  // Text for the screen: it is no path, whatever it looks like.
  echo: (args) => args.every(({ glob }) => !glob) && 'looks',
  // `%d` would work out a sum, and a sum can run a command.
  printf: ([format, ...args]) =>
    /^(?!-)(?:[^%]|%%|%s)*$/.test(format?.text ?? '-') &&
    args.every(({ glob }) => !glob) &&
    'looks',
  true: only(/^$/),
  pwd: only(/^$/),
  sleep: only(/^\d+$/),
  date: only(/^(?:-u ?)?(?:\+.*)?$/),
  which: only(/^[\w-]+(?: [\w-]+)*$/),
  test,
  '[': (args, place) => args.at(-1)?.text === ']' && test(args.slice(0, -1), place),

  mkdir: makes({ letters: 'p' }),
  touch: makes({}),
  cp: put(reads),
  mv: put((word, place) => inProject(word, place) && !isFolder(word, place)),

  curl,
  git,
  gh,
  podium,
  ...Object.fromEntries(
    Object.entries(MANAGERS).map(([name, manager]) => [name, packages(manager)]),
  ),
  ...Object.fromEntries(['npx', 'bunx', ...JS_TOOLS].map((name) => [name, runsTool])),
  ...Object.fromEntries(JS_TOOLS.map((name) => [name, tool])),
  turbo,
  pytest,
  python: verbs(/^-m$/, verbs(/^pytest$/, pytest)),
  python3: verbs(/^-m$/, verbs(/^pytest$/, pytest)),
  cargo,
  go,
  make: known('runs', { values: { '-j': count } }, matching(STEP)),
}

const VERSION = /^(?:node|npm|pnpm|yarn|bun|git|gh|python3?|go|cargo|rustc|tsc|podium)$/

function effectOf({ words, writes: targets, heredoc }: SimpleCommand, place: Place): Effect {
  const outputs = targets.filter(({ text }) => text !== '/dev/null')
  if (!outputs.every((target) => writes(target, place))) return false
  // They change how a program shows things, not what it does.
  let n = 0
  while (/^(?:CI|NO_COLOR|FORCE_COLOR)=\w*$/.test(words[n]?.text ?? '')) n += 1
  if (words[n]?.text === 'timeout' && /^\d+$/.test(words[n + 1]?.text ?? '')) n += 2
  const [program, ...args] = words.slice(n)
  if (!program || (program.glob && program.text !== '[')) return false
  if (heredoc && !/^(?:cat|git|podium)$/.test(program.text)) return false
  const effect: Effect =
    args.length === 1 && args[0]?.text === '--version' && VERSION.test(program.text)
      ? 'looks'
      : Object.hasOwn(PROGRAMS, program.text) && (PROGRAMS[program.text] as Rule)(args, place)
  if (!effect || outputs.length === 0) return effect
  return effect === 'runs' ? false : 'writes'
}

/** Whether every part of this command is known to be harmless in a session that works in `folder`. */
export function isOrdinaryCommand(command: string, cwd: string): boolean {
  const folder = cwd.replace(/\\/g, '/')
  // Another shell than the one read here has a use of its own for `%NAME%`.
  if (!folder.startsWith('/') && command.includes('%')) return false
  const commands = readShell(command)
  if (!commands) return false
  let parts = commands
  let place: Place = { folder, at: [resolvePath(folder, '/')] }
  const [first] = commands
  if (first?.words[0]?.text === 'cd') {
    const [, to, more] = first.words
    if (!to || more || first.writes.length > 0 || first.heredoc) return false
    if (!/^[\w./]/.test(to.text) || !inProject(to, place) || isPattern(to.text)) return false
    place = { folder, at: [...new Set([place.at[0] as string, resolvePath(to.text, folder)])] }
    parts = commands.slice(1)
  }
  const effects = parts.map((part) => effectOf(part, place))
  return (
    commands.length > 0 &&
    effects.every((effect) => effect !== false) &&
    !(effects.includes('writes') && effects.includes('runs'))
  )
}

/** Whether this is one `podium` command that works on tasks or sessions, whose rights the server
 *  checks, and nothing beside it: no pattern, and no file written on this machine. */
export function isPodiumWork(command: string, cwd: string): boolean {
  const [call, more] = readShell(command) ?? []
  const [program, ...args] = call?.words ?? []
  return (
    more === undefined &&
    call?.writes.length === 0 &&
    program?.text === 'podium' &&
    args.every(({ glob }) => !glob) &&
    podiumReach(args.map(({ text }) => text)) === 'work' &&
    isOrdinaryCommand(command, cwd)
  )
}

/** Whether a search through files (an agent's own tool, which also looks into hidden ones) finds
 *  only code: by the endings it is given, or by the file or the project's folder it looks in. */
export function isSearchOfCode(
  where: string | undefined,
  endings: string | undefined,
  folder: string,
): boolean {
  const wanted = (endings ?? '').split(/\s+|,(?![^{]*\})/).filter((it) => it && !it.startsWith('!'))
  if (wanted.length > 0)
    return wanted.every((it) =>
      new RegExp(`^[\\w./*-]*\\*\\.(?:${CODE}|\\{${CODE}(?:,${CODE})*\\})$`).test(it),
    )
  if (where === undefined || !isInside(where, folder)) return false
  const root = resolvePath(folder.replace(/\\/g, '/'), '/')
  const rest = resolvePath(where.replace(/\\/g, '/'), root).slice(root.length + 1)
  return CODE_FOLDER.test(rest) || new RegExp(`\\.${CODE}$`).test(rest)
}
