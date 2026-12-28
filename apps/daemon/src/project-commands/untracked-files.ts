/**
 * WHICH UNTRACKED FILES A COMMAND LINE RUNS (POD-18). A tracked file counts for an approval
 * wherever a command names it. An untracked one may be what the commands themselves wrote (a
 * report, a config made from an example), and then it must not take the approval away; or it may
 * be a script swapped in after the approval, and then it must.
 *
 * This reads each line and lets a file off only when EVERY mention of it is plainly data:
 * - an argument of a program that only moves or shows files (`cp a.example config.json`);
 * - where output is sent (`> build.log`);
 * - an argument of another program in a data format (`--outputFile=junit.xml`), and the file is
 *   not marked executable.
 * All else counts, also every file of a line this does not understand (`eval`, `$(…)`, escapes):
 * the person is asked again rather than something running unseen. A script put together from a
 * file (`cp new.sh go.sh && sh go.sh`, `cat new.sh | sh`) makes that file count too.
 */
import { isCheckoutRelativePath } from '@podium/protocol'

/** The words and quoted texts of a shell line that could name a file, as checkout paths. */
export function wordsOf(line: string): string[] {
  const quoted = [...line.matchAll(/"([^"]*)"|'([^']*)'/gu)].map(
    (match) => match[1] ?? match[2] ?? '',
  )
  return [...line.split(/[\s;|&()<>"'`=]+/u), ...quoted].map(asPath).filter(isCheckoutRelativePath)
}

export const asPath = (word: string): string =>
  word.replaceAll('\\', '/').replace(/^(?:\.\/)+/u, '')

/** Programs that run nothing they are given. */
const MOVES_OR_SHOWS = new Set(
  'cd pushd cp mv rm mkdir rmdir touch ln chmod cat tee echo printf test [ ls head tail wc diff cmp grep copy xcopy move ren del erase md rd type'.split(
    ' ',
  ),
)
const INTERPRETER =
  /^(?:sh|bash|zsh|dash|ksh|ash|fish|\.|source|node|nodejs|bun|deno|tsx|ts-node|python[\d.]*|py|ruby|perl|php|lua|rscript|pwsh|powershell|cmd|call)$/u
/** Programs that run their arguments as a command. */
const RUNS_ARGUMENTS = new Set(
  'nohup timeout sudo doas env time nice ionice exec command builtin start setsid stdbuf xargs parallel find'.split(
    ' ',
  ),
)
/** What follows these the line's own words do not tell. */
const NOT_READ = new Set(['for', 'case', 'select', 'function', 'eval', 'alias', 'set', 'trap'])
const KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'do',
  'done',
  'while',
  'until',
  '!',
  '{',
  '}',
])
const BUN_SUBCOMMANDS = new Set([
  'run',
  'x',
  'exec',
  'test',
  'task',
  'install',
  'add',
  'ci',
  'build',
])
const SCRIPT_NAME = /^\S+\.(?:[cm]?[jt]s|[jt]sx|sh|bash|zsh|ps1|py|rb|pl|php|lua|r|bat|cmd)$/iu
const DATA_NAME =
  /\.(?:json|jsonl|ndjson|xml|trx|lcov|log|csv|tsv|html?|css|md|pdf|png|jpe?g|gif|svg|webp|db|sqlite3?|zip|gz|tgz|tar|map|snap)$/iu

type System = 'posix' | 'windows'
type Token = { readonly word: string } | { readonly op: string }

/** The line's words and operators; `undefined` for one this does not understand. */
function tokensOf(line: string, system: System): Token[] | undefined {
  const tokens: Token[] = []
  let word: string | undefined
  const end = (): void => {
    if (word !== undefined) tokens.push({ word })
    word = undefined
  }
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at] as string
    if (char === '`' || (char === '$' && line[at + 1] === '(')) return undefined
    if (char === (system === 'posix' ? '\\' : '^')) return undefined
    if (char === '#' && word === undefined) return undefined
    if (char === '"' || (char === "'" && system === 'posix')) {
      const close = line.indexOf(char, at + 1)
      const text = close < 0 ? undefined : line.slice(at + 1, close)
      if (text === undefined || (char === '"' && /`|\$\(/u.test(text))) return undefined
      if (char === '"' && system === 'posix' && text.includes('\\')) return undefined
      word = (word ?? '') + text
      at = close
    } else if (/[\r\n]/u.test(char)) {
      end()
      tokens.push({ op: ';' })
    } else if (/\s/u.test(char)) {
      end()
    } else if (char === '<' || char === '>') {
      if (word !== undefined && /^\d$/u.test(word)) word = undefined
      end()
      const next = line[at + 1]
      if (next === '(' || (char === '<' && (next === '<' || next === '>'))) return undefined
      if (next === '&') {
        const copied = /^&[\d-]/u.exec(line.slice(at + 1))
        if (!copied) return undefined
        at += 2
        continue
      }
      if (next === '>' || next === '|') at += 1
      tokens.push({ op: char })
    } else if (';|&()'.includes(char)) {
      end()
      if (char === '&' && line[at + 1] === '>') continue
      const double = (char === '|' || char === '&') && line[at + 1] === char
      if (double || (char === '|' && line[at + 1] === '&')) at += 1
      tokens.push({ op: char === '|' && !double ? '|' : ';' })
    } else {
      word = (word ?? '') + char
    }
  }
  end()
  return tokens
}

interface Read {
  /** Words of files the line may run, or that end up in one. */
  readonly runs: Set<string>
  /** Words named as data by a program that may run what it is given. */
  readonly data: Set<string>
  /** Words of one move or output: they count together when one of them is run. */
  readonly moved: string[][]
}

const wordsIn = (texts: readonly string[]): string[] =>
  texts.flatMap((text) => [...wordsOf(text), asPath(text)])

interface Simple {
  readonly words: string[]
  readonly input: string[]
  readonly output: string[]
  piped: boolean
}

function commandsOf(tokens: readonly Token[]): Simple[] | undefined {
  const commands: Simple[] = [{ words: [], input: [], output: [], piped: false }]
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at] as Token
    const current = commands.at(-1) as Simple
    if ('word' in token) current.words.push(token.word)
    else if (token.op === '<' || token.op === '>') {
      const target = tokens[at + 1]
      if (!target || !('word' in target)) return undefined
      ;(token.op === '<' ? current.input : current.output).push(target.word)
      at += 1
    } else {
      current.piped = token.op === '|'
      commands.push({ words: [], input: [], output: [], piped: false })
    }
  }
  return commands
}

/** How many of an interpreter's arguments may be its script; the rest are the script's own. */
function scriptArguments(program: string, args: readonly string[]): number {
  let from = 0
  let clear = false
  if ((program === 'bun' || program === 'deno') && BUN_SUBCOMMANDS.has(args[0] ?? '')) {
    from = 1
    clear = true
  }
  const at = args.findIndex((arg, index) => index >= from && !arg.startsWith('-'))
  if (at < 0) return clear ? from : args.length
  if (/^python|^py$/u.test(program) && args[at - 1] === '-m') clear = true
  return clear || SCRIPT_NAME.test(args[at] as string) ? at + 1 : args.length
}

function readLine(line: string, system: System, into: Read): boolean {
  const variable = system === 'posix' ? /\$/u : /%/u
  const commands = commandsOf(tokensOf(line, system) ?? [])
  if (!commands || (commands.every((c) => c.words.length === 0) && line.trim() !== '')) return false
  const runs = (texts: readonly string[]): void => {
    for (const word of wordsIn(texts)) into.runs.add(word)
  }
  const named = (texts: readonly string[]): void => {
    for (const text of texts) {
      if (/\s/u.test(text) || !DATA_NAME.test(text)) runs([text])
      else for (const word of wordsIn([text])) into.data.add(word)
    }
  }
  let toData = false
  // From the end, so each command knows what reads its output.
  for (const command of commands.reverse()) {
    const words = [...command.words]
    while (KEYWORDS.has(words[0] ?? '')) words.shift()
    while (/^\w+=/u.test(words[0] ?? '')) {
      const value = words.shift() as string
      if (variable.test(line)) runs([value])
      else named([value])
    }
    const first = words.shift() ?? ''
    if (NOT_READ.has(first) || variable.test(first)) return false
    const program = first
      .toLowerCase()
      .replace(/^.*[\\/]/u, '')
      .replace(/\.(?:exe|cmd|bat)$/u, '')
    const moves = first === '' || (program === first.toLowerCase() && MOVES_OR_SHOWS.has(program))
    const files = [...command.input, ...command.output]
    runs([first])
    if (moves && (!command.piped || toData)) {
      into.moved.push(wordsIn([...words, ...files]))
    } else if (moves) {
      runs([...words, ...files])
    } else {
      runs(command.input)
      into.moved.push(wordsIn(command.output))
      if (INTERPRETER.test(program)) {
        const count = scriptArguments(program, words)
        if (words.slice(0, count).some((word) => variable.test(word))) return false
        runs(words.slice(0, count))
        named(words.slice(count))
      } else if (
        RUNS_ARGUMENTS.has(program) ||
        words.some((word) => INTERPRETER.test(word.toLowerCase().replace(/^.*[\\/]/u, '')))
      ) {
        runs(words)
      } else named(words)
    }
    toData = moves && (!command.piped || toData)
  }
  return true
}

const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase()

/** Whether the file at `run` may be, or lie in, what `word` names. */
const touches = (word: string, run: string): boolean => {
  const folder = word.replace(/\/$/u, '').toLowerCase()
  return (
    folder === '.' || baseOf(folder) === baseOf(run) || run.toLowerCase().startsWith(`${folder}/`)
  )
}

/**
 * Whether an untracked file counts, by the word that names it: `runs` always; `data` only when
 * the file is marked executable; `moved` not at all.
 */
export function untrackedUse(
  lines: readonly { readonly line: string; readonly system: System }[],
): (word: string) => 'runs' | 'data' | 'moved' {
  const read: Read = { runs: new Set(), data: new Set(), moved: [] }
  for (const { line, system } of lines) {
    if (!readLine(line, system, read)) for (const word of wordsOf(line)) read.runs.add(word)
  }
  // What goes into a file that is run is run; again until nothing more joins.
  let open = read.moved
  for (let joined = true; joined; ) {
    joined = false
    const rest: string[][] = []
    for (const group of open) {
      if (group.some((word) => word !== '' && [...read.runs].some((run) => touches(word, run)))) {
        for (const word of group) read.runs.add(word)
        joined = true
      } else rest.push(group)
    }
    open = rest
  }
  const moved = new Set(open.flat())
  return (word) => {
    if (read.runs.has(word)) return 'runs'
    if (read.data.has(word)) return 'data'
    return moved.has(word) ? 'moved' : 'runs'
  }
}
