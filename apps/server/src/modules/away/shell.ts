/**
 * WHICH SHELL COMMANDS ARE ORDINARY (POD-248): those Podium can read in full (`shell-words.ts`) and
 * whose every part it knows to be harmless. Every other command counts as hard to undo, whatever
 * it is: the cost of not knowing one is a look by the overseer.
 *
 * Each program has a rule of its own over its arguments. For all of them a path must not lead to
 * a secret (`paths.ts`), and what they write stays in the session's folder or the temporary one.
 *
 * WHAT THIS CANNOT KNOW: a symlink in the folder that leads out of it, and what the project's own
 * scripts and tests do. Whoever may edit the project's code may run it.
 */
import { podiumReach } from '@podium/model'
import { isOrdinaryWrite, isSecretPath, resolvePath } from './paths'
import { readShell, type SimpleCommand, type Word } from './shell-words'

interface Place {
  readonly folder: string
  /** Every folder the command can stand in by now: a `cd` may have failed. */
  readonly at: readonly string[]
}

type Rule = (args: readonly Word[], place: Place) => boolean

// ---------------------------------------------------------------------------
// Paths among the arguments
// ---------------------------------------------------------------------------

/** What of an argument may be a path: all of it, and what stands behind `=`, `:`, `@` or `-x`. */
const pathsIn = (text: string): string[] =>
  [
    text,
    ...text.split(/[=:,@]/),
    ...(/^-\w./.test(text) ? [text.slice(2)] : []),
    // In a longer text only what looks like one.
    ...(/\s/.test(text) ? text.split(/\s+/).filter((part) => /[/.~]/.test(part)) : []),
  ].filter((path) => path !== '')

const showsSecret = (word: Word, { folder, at }: Place): boolean =>
  pathsIn(word.text).some((path) => at.some((from) => isSecretPath(path, folder, from)))

/** A pattern in the folder whose files are told by their ending is no way to a secret. */
const openGlob = (text: string): boolean =>
  !/(?:^|\/)\.[^/]*[*?[]|^[~/]|\.\./.test(text) && /\.\w+$/.test(text)

// `config/*.json` can be `config/credentials.json`. With the pattern in the folder's name only, the
// file is the one that is said.
const DATA_GLOB = /[*?[][^/]*\.(?:json|ya?ml|toml|ini|txt|cfg|conf|db|sqlite)$/i

const reads = (word: Word, place: Place): boolean =>
  !word.computed &&
  (!word.glob || (openGlob(word.text) && !DATA_GLOB.test(word.text))) &&
  !showsSecret(word, place)

const writes = (word: Word, { folder, at }: Place): boolean =>
  !word.computed && at.every((from) => isOrdinaryWrite(word.text, folder, from))

const isFolder = (path: string, { folder, at }: Place): boolean =>
  at.every((from) => resolvePath(path, from) === resolvePath(folder, '/'))

/** For a program that may write where its arguments say: each path stays inside. */
const staysInside = (word: Word, place: Place): boolean =>
  reads(word, place) &&
  (/^\w+:\/\//.test(word.text) ||
    pathsIn(word.text)
      .filter((path) => /^~|^\w:|\.\.|\//.test(path))
      .every((path) => writes({ ...word, text: path }, place) || isFolder(path, place)))

/** Whether this path is in the session's folder. */
const isInFolder = (path: string, { folder, at }: Place): boolean => {
  const root = resolvePath(folder, '/')
  return at.every((from) => `${resolvePath(path, from)}/`.startsWith(`${root}/`))
}

/** In the session's own folder all the time: there git and the runners read what the project says. */
const inProject = (place: Place): boolean => isInFolder('.', place)

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

const isOption = (word: Word | undefined): boolean => word !== undefined && /^-./.test(word.text)
const positional = (args: readonly Word[]): Word[] => args.filter((word) => !isOption(word))
const texts = (args: readonly Word[]): string[] => args.map((word) => word.text)

/** Every argument is one of these words. */
const only =
  (pattern: RegExp): Rule =>
  (args) =>
    args.every((word) => pattern.test(word.text) && !word.computed && !word.glob)

/** Shows files. `not`: the options that write, or run something. */
const shows =
  (not?: RegExp): Rule =>
  (args, place) =>
    args.every((word) => reads(word, place) && !not?.test(word.text))

/** Shows names and sizes, never what is in a file, so any pattern will do. */
const lists =
  (not?: RegExp): Rule =>
  (args, place) =>
    args.every((word) => reads({ ...word, glob: false }, place) && !not?.test(word.text))

/** The patterns a search takes for file names are quoted: `-g '.e*'` finds `.env`. */
const asksOpenFiles = (text: string): boolean =>
  text.split('=').every((part) => !/[*?[]/.test(part) || part.startsWith('!') || openGlob(part))

/** What a search looks for: its first argument, unless an option gave it. */
const soughtIn = (args: readonly Word[]): Word | undefined =>
  args.some((word) => /^(?:-\w*[ef]|--(?:regexp|file|files)\b)/.test(word.text))
    ? undefined
    : args.find(
        (word, n) =>
          !isOption(word) && !/^(?:-\w*g|--(?:i?glob|include))$/.test(args[n - 1]?.text ?? ''),
      )

const searches =
  (not?: RegExp): Rule =>
  (args, place) => {
    const pattern = soughtIn(args)
    return args.every((word) =>
      word === pattern ? !word.computed : reads(word, place) && !not?.test(word.text),
    )
  }

/** A search through the whole folder goes through its `.env` as well, and one outside it through
 *  those of other projects. */
const grep: Rule = (args, place) => {
  if (!searches()(args, place)) return false
  const deep = args.some((word) => /^(?:-\w*[rR]|--(?:dereference-)?recursive)/.test(word.text))
  if (!deep) return true
  const pattern = soughtIn(args)
  const places = positional(args).filter((word) => word !== pattern)
  if (!inProject(place) || !places.every((word) => isInFolder(word.text, place))) return false
  return (
    args.some((word) => /^--include=.*\.\w+$/.test(word.text)) ||
    (places.length > 0 && places.every((word) => !isFolder(word.text, place)))
  )
}

const jq: Rule = (args, place) =>
  searches(/^(?:-\w*[fL]|--(?:rawfile|slurpfile|from-file|run-tests))/)(args, place) &&
  args.every((word) => !/\$ENV|\benv\b/.test(word.text))

/** The second name of these is a file they write. */
const oneFile: Rule = (args, place) => shows()(args, place) && positional(args).length <= 1

const changes =
  (options: RegExp): Rule =>
  (args, place) =>
    args.every((word) => (isOption(word) ? options.test(word.text) : writes(word, place)))

/** Whether a copy or a move of this ends where it may. Into a folder it keeps its own last name, and
 *  `x/.` or a pattern brings names that are not said here. */
const landsWell = (from: Word, to: Word, place: Place): boolean => {
  const [name = ''] = /[^/]*$/.exec(from.text) ?? []
  if (from.glob || /^\.{0,2}$/.test(name))
    return isInFolder(from.text, place) && !isFolder(to.text, place)
  return writes({ ...to, text: `${to.text}/${name}` }, place)
}

/** `cp` and `mv`: the last name is where to. */
const into =
  (options: RegExp, from: (word: Word, place: Place) => boolean): Rule =>
  (args, place) => {
    const names = positional(args)
    const to = names.pop()
    return (
      to !== undefined &&
      names.length > 0 &&
      args.every((word) => !isOption(word) || options.test(word.text)) &&
      names.every((word) => from(word, place) && landsWell(word, to, place)) &&
      (writes(to, place) || (!to.computed && isFolder(to.text, place)))
    )
  }

const ADDRESS = '(?:\\d+|\\$|/[^/\\\\\\n]*/)'
const SED_STEP = new RegExp(
  `^\\s*(?:${ADDRESS}(?:,(?:${ADDRESS}|\\+\\d+))?)?\\s*(?:[pdq=]|s([/|#,:@])(?:(?!\\1)[^\\\\\\n]|\\\\.)*\\1(?:(?!\\1)[^\\\\\\n]|\\\\.)*\\1[gipI\\d]*)\\s*$`,
)

/** Only printing and replacing: `w`, `e` and `r` reach other files and programs. */
const sed: Rule = (args, place) => {
  const inPlace = args.some((word) => /^-i(?:\.\w+)?$/.test(word.text))
  // macOS writes `-i ''`.
  const rest = args.filter((word) => !(inPlace && /^(?:-i.*)?$/.test(word.text)))
  if (rest.some((word) => isOption(word) && !/^-(?:[nErsu]+|e|-quiet)$/.test(word.text)))
    return false
  const scripts = rest.filter((_, n) => rest[n - 1]?.text === '-e')
  const files = rest.filter((word) => !isOption(word) && !scripts.includes(word))
  if (scripts.length === 0) scripts.push(...files.splice(0, 1))
  return (
    scripts.length > 0 &&
    scripts.every(
      (word) => !word.computed && word.text.split(';').every((step) => SED_STEP.test(step)),
    ) &&
    files.every((word) => (inPlace ? writes(word, place) && !word.glob : reads(word, place)))
  )
}

/** Prints fields. A program with a pipe, a redirect, `system` or `ENVIRON` in it is not read. */
const awk: Rule = (args, place) => {
  const [program, ...files] = args.filter((word) => !/^-F/.test(word.text))
  return (
    program !== undefined &&
    !isOption(program) &&
    !program.computed &&
    !/system|getline|ENVIRON|[|>@]/.test(program.text) &&
    files.every((word) => !isOption(word) && reads(word, place))
  )
}

const CURL_FLAGS =
  /^(?:-[sSfLIivgk]+|--(?:silent|show-error|fail|location|head|include|compressed))$/
const ONE_ADDRESS = /^(?:https?:\/\/)?[\w.-]+(?::\d+)?(?:[/?][^@\s]*)?$/

/** An address by its number, however that is written, and the hosts that hand a machine of a cloud
 *  its keys. */
const isKeyHost = (address: string): boolean => {
  const host = address
    .replace(/^https?:\/\//, '')
    .replace(/[:/?][\s\S]*$/, '')
    .toLowerCase()
  return (
    (host !== '127.0.0.1' && /^(?:0x[\da-f]*|\d+)(?:\.(?:0x[\da-f]*|\d+))*\.?$/.test(host)) ||
    /169\D254|(?:^|\.)(?:metadata|instance-data)(?:\.|$)|\.internal\.?$/.test(host)
  )
}

/** A plain GET of one address. */
const curl: Rule = (args, place) => {
  const addresses: string[] = []
  for (let n = 0; n < args.length; n += 1) {
    const { text, computed } = args[n] as Word
    const value = args[n + 1]
    if (computed) return false
    if (/^-[sSfLIivgk]*o$/.test(text)) {
      if (!value || !(value.text === '/dev/null' || writes(value, place))) return false
      n += 1
    } else if (/^(?:-m|-w|--max-time|--connect-timeout|--retry)$/.test(text)) {
      if (!value || value.computed || /^@|%output/.test(value.text)) return false
      n += 1
    } else if (/^(?:-H|--header)$/.test(text)) {
      if (!value || value.computed || !/^accept:/i.test(value.text)) return false
      n += 1
    } else if (!isOption(args[n])) addresses.push(text)
    else if (!CURL_FLAGS.test(text)) return false
  }
  const [address = ''] = addresses
  return addresses.length === 1 && ONE_ADDRESS.test(address) && !isKeyHost(address)
}

// ---------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------

/** Runs another program, writes a file or reaches outside, on whatever git command it stands.
 *  Git takes the front of an option's name for the option. */
const GIT_NOT = /^--(?:o(?!n|r)|e(?!xclude|rror|ncoding|xtended)|textc|up|rece|no-index)/
const REF = /^(?!-)[\w./@~^{}+-]+$/
const isRef = (word: Word | undefined): boolean =>
  word !== undefined && REF.test(word.text) && !word.computed && !word.glob

/** Not `--no-verify`: the project's own checks are part of a commit. */
const commit: Rule = (args, place) => {
  for (let n = 0; n < args.length; n += 1) {
    const word = args[n] as Word
    // Its message is text, wherever it comes from.
    if (/^(?:-[asqv]*m|--message|--trailer)$/.test(word.text)) n += 1
    else if (/^(?:-F|--file)$/.test(word.text)) {
      n += 1
      const file = args[n]
      if (!file || (file.text !== '-' && !reads(file, place))) return false
    } else if (!isOption(word)) {
      if (!reads(word, place)) return false
    } else if (
      !/^(?:-[asqv]+|--|--(?:message|author|date)=[\s\S]*|--(?:amend|no-edit|allow-empty|all|quiet|signoff))$/.test(
        word.text,
      )
    )
      return false
  }
  return true
}

const GIT: Readonly<Record<string, Rule>> = {
  ...Object.fromEntries(
    'status log diff show blame rev-parse ls-files ls-tree describe shortlog merge-base cat-file rev-list name-rev for-each-ref show-ref diff-tree diff-index count-objects check-ignore version'
      .split(' ')
      .map((name) => [name, shows(GIT_NOT)]),
  ),
  grep: searches(new RegExp(`${GIT_NOT.source}|^-O`)),
  branch: only(
    /^(?:-[arv]+|--(?:all|remotes|list|show-current|verbose|contains|merged|no-merged|sort=[\w:-]+|format=.*)|(?!-)[\w./*-]+)$/,
  ),
  reflog: (args, place) =>
    (args.length === 0 || args[0]?.text === 'show') && shows(GIT_NOT)(args, place),
  remote: (args) => /^(?:|-v|show \S+|get-url \S+)$/.test(texts(args).join(' ')),
  stash: (args, place) =>
    /^(?:list|show)$/.test(args[0]?.text ?? '') && shows(GIT_NOT)(args, place),
  worktree: (args) => /^list(?: --porcelain)?$/.test(texts(args).join(' ')),
  // One key by its name: some hold a token, and a list shows them all.
  config: (args) =>
    args.length === 2 &&
    /^(?:--get|--get-all|get)$/.test(args[0]?.text ?? '') &&
    only(/^(?!-|url\.)(?![\s\S]*(?:token|password|secret|extraheader|credential))/i)(
      args.slice(1),
      NOWHERE,
    ),
  add: (args, place) =>
    args.every((word) =>
      isOption(word)
        ? /^(?:-[AuvnN]+|--|--(?:all|update|intent-to-add))$/.test(word.text)
        : staysInside(word, place),
    ),
  commit,
  mv: (args, place) => into(/^-[vn]$/, writes)(args, place),
  switch: (args) =>
    /^(?:-c|--create)$/.test(args[0]?.text ?? '')
      ? args.length > 1 && args.slice(1).every(isRef)
      : args.length === 1 && isRef(args[0]),
  checkout: (args) => args[0]?.text === '-b' && args.length > 1 && args.slice(1).every(isRef),
  // From a remote by its name: an address or a folder is another program's word.
  fetch: (args) =>
    /^(?:|[\w-]+)$/.test(args[0]?.text ?? '') &&
    only(/^(?:--(?:all|tags|quiet)|(?!-)[\w./-]+)$/)(args, NOWHERE),
}

const git: Rule = (args, place) => {
  let at = place
  let n = 0
  while (isOption(args[n])) {
    const text = args[n]?.text as string
    if (text === '-C') {
      const moved = move(args[n + 1], at)
      if (!moved) return false
      at = moved
      n += 2
    } else if (/^(?:--no-pager|-P)$/.test(text)) n += 1
    else return false
  }
  const name = args[n]?.text ?? ''
  return Object.hasOwn(GIT, name) && inProject(at) && (GIT[name] as Rule)(args.slice(n + 1), at)
}

const gh: Rule = (args, place) =>
  /^(?:(?:pr|issue|run|release|repo|workflow) (?:view|list|status|checks|diff)|search \w+|status|auth status)(?: |$)/.test(
    texts(args).join(' '),
  ) && shows(/^(?:-w|-t|--web|--show-token)$/)(args, place)

// ---------------------------------------------------------------------------
// Building and testing
// ---------------------------------------------------------------------------

/** Options with which a runner would run something else than the project says. */
const RUNNER_NOT =
  /^--(?:script-shell|shell|node-options|globalconfig|userconfig|registry|import|require|preload|exec|toolexec|rcfile|init-script|eval|print)\b|^-[repI]$/

/** A tool that checks, builds or formats the project. */
const tool: Rule = (args, place) =>
  inProject(place) && args.every((word) => staysInside(word, place) && !RUNNER_NOT.test(word.text))

const TOOLS =
  'tsc tsgo vitest jest mocha ava biome eslint prettier oxlint stylelint turbo pytest mypy ruff black isort flake8 pyright rustfmt gofmt shellcheck golangci-lint'.split(
    ' ',
  )

/** A script by its name in the project's list; a file is no name. */
const isScriptName = (word: Word | undefined): boolean =>
  word !== undefined &&
  !word.computed &&
  !word.glob &&
  /^[\w@][\w:@.-]*$/.test(word.text) &&
  !/\.(?:[cm]?[jt]sx?|sh|py|rb|wasm|json)$/i.test(word.text)

/** The arguments behind a package manager's own options, or undefined for one not known here. */
function behindOptions(args: readonly Word[], place: Place): readonly Word[] | undefined {
  let n = 0
  while (isOption(args[n])) {
    const word = args[n] as Word
    if (/^(?:--cwd|--prefix|-C|--dir|--filter|-F|--workspace|-w)$/.test(word.text)) {
      const value = args[n + 1]
      if (!value || !staysInside(value, place)) return undefined
      n += 2
    } else if (/^--(?:cwd|prefix|dir|filter|workspace)=/.test(word.text)) {
      if (!staysInside(word, place)) return undefined
      n += 1
    } else if (/^(?:-s|--silent|--bun|--workspaces|--recursive|--if-present)$/.test(word.text))
      n += 1
    else return undefined
  }
  return args.slice(n)
}

const packages: Rule = (args, place) => {
  const [verb, ...rest] = behindOptions(args, place) ?? []
  if (!verb || verb.computed || !inProject(place)) return false
  switch (verb.text) {
    case 'run':
    case 'run-script': {
      const script = behindOptions(rest, place)
      if (!script) return false
      return script.length === 0 || (isScriptName(script[0]) && tool(script.slice(1), place))
    }
    case 'test':
    case 't':
    case 'build':
    case 'lint':
    case 'typecheck':
    case 'check':
    case 'format':
      return tool(rest, place)
    case 'ci':
    case 'install':
    case 'i':
      // With a name it brings in something new.
      return only(
        /^--(?:frozen-lockfile|immutable|prefer-offline|offline|ignore-scripts|no-audit|no-fund|silent)$/,
      )(rest, place)
    case 'ls':
    case 'list':
    case 'why':
    case 'outdated':
    case 'view':
      return shows(RUNNER_NOT)(rest, place)
    case 'exec':
    case 'x':
      return runsTool(rest, place)
    default:
      return false
  }
}

const runsTool: Rule = (args, place) => {
  const rest = /^--(?:no-install|bun|no)$/.test(args[0]?.text ?? '') ? args.slice(1) : args
  return TOOLS.includes(rest[0]?.text ?? '') && tool(rest.slice(1), place)
}

const verbs =
  (pattern: RegExp, not?: RegExp): Rule =>
  ([verb, ...rest], place) =>
    pattern.test(verb?.text ?? '') &&
    !verb?.computed &&
    tool(rest, place) &&
    !rest.some((word) => not?.test(word.text))

const go: Rule = (args, place) =>
  verbs(/^(?:build|test|vet|fmt|list|version|run|doc)$/, /^-+(?:exec|toolexec|overlay|modfile)/)(
    args,
    place,
  ) &&
  // A module's address is a program from the network.
  (args[0]?.text !== 'run' || /^\./.test(positional(args.slice(1))[0]?.text ?? ''))

const python: Rule = (args, place) =>
  args[0]?.text === '-m' &&
  /^(?:pytest|unittest|mypy|ruff|black|isort|flake8)$/.test(args[1]?.text ?? '') &&
  tool(args.slice(2), place)

// ---------------------------------------------------------------------------
// All of them
// ---------------------------------------------------------------------------

const podium: Rule = (args, place) =>
  /^(?:work|read)$/.test(podiumReach(texts(args))) && !args.some((word) => showsSecret(word, place))

/** For a rule that looks at no path. */
const NOWHERE: Place = { folder: '/', at: [] }

const each = (names: string | readonly string[], rule: Rule): Record<string, Rule> =>
  Object.fromEntries(
    (typeof names === 'string' ? names.split(' ') : names).map((name) => [name, rule]),
  )

/** `a[$(x)]` where a number is expected: the shell works it out, and runs x. */
const noSums: Rule = (args) => args.every((word) => !/\[[\s\S]*[$`]/.test(word.text))
const testRule: Rule = (args, place) => noSums(args, place) && lists()(args, place)

const PROGRAMS: Readonly<Record<string, Rule>> = {
  ...each('ls stat du df basename dirname realpath readlink', lists()),
  test: testRule,
  ...each(
    'cat head tail wc diff cmp comm cut tr nl fold column tac rev paste join md5 md5sum shasum sha1sum sha256sum sha512sum cksum od hexdump strings',
    shows(),
  ),
  file: lists(/^-\w*[Cm]|^--[cm]/),
  tree: lists(/^-\w*o|^--o/),
  sort: shows(/^-\w*o|^--[oc]/),
  ...each('uniq xxd', oneFile),
  jq,
  ...each('grep egrep fgrep', grep),
  rg: searches(/^--(?:pre|hostname-bin|hidden|no-ignore|unrestricted)|^-\w*[u.]/),
  find: lists(/^-(?:exec|ok|delete|fprint|fls)/),
  fd: searches(/^(?:-\w*[xX]|--exec)/),
  sed,
  ...each('awk gawk', awk),
  // Text for the screen: it is no path, whatever it looks like.
  echo: () => true,
  printf: (args) => !/^-v/.test(args[0]?.text ?? ''),
  ...each('true false : pwd whoami id uname wait', only(/^-?\w*$/)),
  hostname: (args) => args.length === 0,
  sleep: only(/^[\d.]+[smh]?$/),
  seq: only(/^-?[\d.]+$/),
  date: only(/^(?:-u|-I\w*|\+[\s\S]*)$/),
  which: only(/^(?:-a|[\w.+-]+)$/),
  type: only(/^(?:-[aptf]+|[\w.+-]+)$/),
  command: (args, place) =>
    /^-[vV]$/.test(args[0]?.text ?? '') && only(/^[\w.+-]+$/)(args.slice(1), place),
  exit: only(/^\d+$/),
  set: only(/^(?:-[eux]+o?|-o|pipefail)$/),
  ps: only(/^(?:aux|-ef|-e|-A|-p|\d+)$/),
  tar: (args, place) =>
    args.length === 2 && /^-?t[vzjJ]*f$/.test(args[0]?.text ?? '') && reads(args[1] as Word, place),

  mkdir: changes(/^-[pv]+$/),
  touch: changes(/^-[acm]+$/),
  tee: changes(/^-a$/),
  mv: into(/^-[nfv]+$/, writes),
  cp: into(/^-[RrafpPnv]+$/, reads),
  chmod: ([mode, ...files], place) =>
    /^[ua]?\+x$/.test(mode?.text ?? '') && files.every((word) => writes(word, place)),

  curl,
  git,
  gh,
  podium,
  ...each('bun npm pnpm yarn', packages),
  ...each('bunx npx', runsTool),
  ...each(TOOLS, tool),
  ...each('python python3', python),
  ...each(
    'make just',
    (args, place) => inProject(place) && only(/^(?:-j\d*|-[ksn]|(?!-)[\w.:-]+)$/)(args, place),
  ),
  cargo: verbs(/^(?:build|check|test|clippy|fmt|doc|tree|metadata|run|bench)$/, /^--config/),
  go,
  ...each('swift dotnet', verbs(/^(?:build|test)$/)),
  ...each('mvn gradle', verbs(/^(?:test|build|compile|check|verify)$/)),
  docker: only(/^(?:ps|images|-a|-q)$/),
}

/** Variables before a program that change how it shows things, not what it does. */
const SETTINGS =
  /^(?:CI|NODE_ENV|FORCE_COLOR|NO_COLOR|CLICOLOR|LANG|LC_ALL|TZ|TERM|COLUMNS|RUST_BACKTRACE|RUST_LOG|PYTHONUNBUFFERED)=[\w.:/,-]*$/

/** `timeout 60 x` and `time x` are x. */
function untimed(words: readonly Word[]): readonly Word[] {
  if (words[0]?.text === 'time') return untimed(words.slice(1))
  return words[0]?.text === 'timeout' && /^\d+[smh]?$/.test(words[1]?.text ?? '')
    ? untimed(words.slice(2))
    : words
}

function isOrdinaryPart(command: SimpleCommand, place: Place): boolean {
  if (!command.assignments.every((word) => SETTINGS.test(word.text) && !word.computed)) return false
  for (const { kind, target } of command.redirects) {
    if (target.text === '/dev/null' && !target.computed) continue
    if (target.glob || !(kind === 'read' ? reads : writes)(target, place)) return false
  }
  const words = untimed(command.words)
  // `[ x ]` is `test x`.
  if (words[0]?.text === '[')
    return words.at(-1)?.text === ']' && testRule(words.slice(1, -1), place)
  const [program, ...args] = words
  if (!program || program.computed || program.glob) return false
  if (args.length === 1 && args[0]?.text === '--version' && /^[a-z][\w-]*$/.test(program.text))
    return true
  return Object.hasOwn(PROGRAMS, program.text) && (PROGRAMS[program.text] as Rule)(args, place)
}

/** The place after a `cd` there, or undefined when it leads out. */
function move(to: Word | undefined, place: Place): Place | undefined {
  if (!to || to.computed || to.glob || /^-|^$/.test(to.text)) return undefined
  const { folder, at } = place
  const next = at.map((from) => resolvePath(to.text, from))
  return next.every((path) => isFolder(path, place) || isOrdinaryWrite(path, folder))
    ? { folder, at: [...new Set([...at, ...next])] }
    : undefined
}

/** Whether every part of this command is known to be harmless in a session that works in `folder`. */
export function isOrdinaryCommand(command: string, cwd: string): boolean {
  const folder = cwd.replace(/\\/g, '/')
  // Another shell than the one read here may take `%NAME%`, `^` and a backtick for its own.
  if (!folder.startsWith('/') && /[%^`]/.test(command)) return false
  const commands = readShell(command)
  if (!commands || commands.length === 0) return false
  let place: Place = { folder, at: [folder] }
  for (const part of commands) {
    if (part.words[0]?.text !== 'cd') {
      if (!isOrdinaryPart(part, place)) return false
      continue
    }
    const moved =
      part.words.length === 2 && part.assignments.length + part.redirects.length === 0
        ? move(part.words[1], place)
        : undefined
    if (!moved) return false
    place = moved
  }
  return true
}
