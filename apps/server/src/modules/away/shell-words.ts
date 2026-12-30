/**
 * A SHELL COMMAND TAKEN APART (POD-248), for the rule that says which ones are ordinary
 * (`shell.ts`). Pure, and no whole shell: what it does not read surely it does not read at all,
 * and the command then counts as hard to undo.
 *
 * Read: simple commands between newlines, `;`, `&`, `&&`, `||`, `|`, in `( )`, `{ }`, `$( )` and
 * backticks; quotes, escapes, redirects, heredocs, and the few variables whose value is known or
 * tells nothing. Not read: every other variable, `$(( ))`, `${x:-y}`, `$'…'`, `<( )`, brace
 * lists, functions. Words such as `if`, `for` and `eval` come out as programs, and no rule knows
 * them.
 */

export interface Word {
  /** As the program gets it: quotes and escapes gone, `$HOME` as `~`. */
  readonly text: string
  /** It holds an unquoted `*`, `?` or `[`. */
  readonly glob: boolean
  /** Part of it is what another command prints; that command is in the list as well. */
  readonly computed: boolean
}

export interface Redirect {
  readonly kind: 'read' | 'write'
  readonly target: Word
}

export interface SimpleCommand {
  /** `A=1` before the program. */
  readonly assignments: readonly Word[]
  /** The program and its arguments. */
  readonly words: readonly Word[]
  readonly redirects: readonly Redirect[]
}

/** Variables an ordinary command may use. No other one is known, and it may hold a secret. */
const VARIABLES: Readonly<Record<string, string>> = {
  HOME: '~',
  PWD: '.',
  TMPDIR: '/tmp',
  '?': '0',
  '#': '0',
  $: '1',
  '!': '1',
}

class Unreadable extends Error {}
const stop = (): never => {
  throw new Unreadable()
}

/** Every simple command in it, in order, or undefined when one part cannot be read surely. */
export function readShell(source: string): readonly SimpleCommand[] | undefined {
  // A control character shows as nothing and may end a line.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is looked for.
  if (/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/.test(source)) return undefined
  const found: SimpleCommand[] = []
  try {
    read(source, 0, undefined, found)
    return found
  } catch (error) {
    if (error instanceof Unreadable) return undefined
    throw error
  }
}

/** Reads commands from `at` to the closing `end`, or to the end of the text; returns where. */
function read(
  source: string,
  at: number,
  end: ')' | '}' | undefined,
  found: SimpleCommand[],
): number {
  let assignments: Word[] = []
  let words: Word[] = []
  let redirects: Redirect[] = []
  let heredocs: { readonly mark: string; readonly literal: boolean }[] = []
  /** A group just closed: only a redirect or an operator may follow it. */
  let closed = false

  const empty = (): boolean => words.length + assignments.length + redirects.length === 0
  const finish = (): void => {
    if (!empty()) found.push({ assignments, words, redirects })
    assignments = []
    words = []
    redirects = []
    closed = false
  }

  let i = at
  while (i < source.length) {
    const c = source[i] as string
    if (c === ' ' || c === '\t') {
      i += 1
    } else if (source.startsWith('\\\n', i)) {
      i += 2
    } else if (c === '\n') {
      finish()
      i += 1
      for (const heredoc of heredocs) i = skipHeredoc(source, i, heredoc)
      heredocs = []
    } else if (c === '#') {
      // A comment, unless the shell does not take it for one: then what it hides would run.
      const line = /^[^\n]*/.exec(source.slice(i))?.[0] ?? ''
      if (/[;&|`$()<>]/.test(line)) stop()
      i += line.length
    } else if (c === ')' || (c === '}' && end === '}' && empty())) {
      if (c !== end || heredocs.length > 0) stop()
      finish()
      return i + 1
    } else if (c === '(' || (c === '{' && /\s/.test(source[i + 1] ?? ''))) {
      // `name()` makes a function, and `x (…)` is no command.
      if (!empty() || closed || source[i + 1] === '(') stop()
      i = read(source, i + 1, c === '(' ? ')' : '}', found)
      closed = true
    } else if (/^(?:&>>?|\d*(?:[<>]|>>))/.test(source.slice(i, i + 12))) {
      const [operator] = /^(?:&>>?|\d*(?:<<<|<<-?|<>|<&|<|>>|>&|>\||>))/.exec(
        source.slice(i, i + 12),
      ) ?? [stop()]
      i += operator.length
      if (source[i] === '(') stop()
      while (source[i] === ' ' || source[i] === '\t') i += 1
      const from = i
      const [target, next] = readWord(source, i, found)
      i = next
      const kind = operator.replace(/^\d+/, '')
      if (kind === '<<-' || kind === '<>') stop()
      if (kind === '<<') {
        const written = source.slice(from, next)
        const [, quote, mark] = /^(['"]?)(\w+)\1$/.exec(written) ?? [stop()]
        heredocs.push({ mark: mark as string, literal: quote !== '' })
      } else if (kind === '<<<') {
        // Text for the program's input.
      } else if (/^[<>]&$/.test(kind) && /^(?:\d|-)$/.test(target.text)) {
        // One of the streams that are open already.
      } else {
        redirects.push({ kind: kind.startsWith('<') ? 'read' : 'write', target })
      }
    } else if (/[;&|]/.test(c)) {
      const [operator] = /^(?:&&|\|\||\|&|;(?!;)|&|\|)/.exec(source.slice(i)) ?? [stop()]
      if (empty() && !closed) stop()
      finish()
      i += operator.length
    } else {
      if (closed) stop()
      const from = i
      const [word, next] = readWord(source, i, found)
      i = next
      if (words.length > 0) words.push(word)
      else if (/^\w+\+?=/.test(source.slice(from, next))) assignments.push(word)
      else if (word.text !== '!' || word.computed) words.push(word)
    }
  }
  if (end !== undefined || heredocs.length > 0) stop()
  finish()
  return i
}

/** Its text goes to the program. The shell looks for commands in it unless the mark is quoted. */
function skipHeredoc(
  source: string,
  at: number,
  heredoc: { readonly mark: string; readonly literal: boolean },
): number {
  let i = at
  while (i < source.length) {
    const lineEnd = source.indexOf('\n', i)
    const line = source.slice(i, lineEnd === -1 ? undefined : lineEnd)
    // The newline after the mark still ends the command it stands in.
    if (line === heredoc.mark) return lineEnd === -1 ? source.length : lineEnd
    if (!heredoc.literal && /[$`\\]/.test(line)) stop()
    if (lineEnd === -1) break
    i = lineEnd + 1
  }
  return stop()
}

/** One word, and where it ends. */
function readWord(source: string, at: number, found: SimpleCommand[]): [Word, number] {
  let text = ''
  let glob = false
  let computed = false
  let i = at
  // zsh: `=name` is where that program is, and `>!name` writes over it.
  if (/^(?:=[\w./-]|!\S)/.test(source.slice(at, at + 2))) stop()
  /** `$…` or a backtick at `i`, in quotes or not. */
  const expand = (): void => {
    if (source[i] === '`') {
      const close = source.indexOf('`', i + 1)
      const inner = close === -1 ? stop() : source.slice(i + 1, close)
      if (inner.includes('\\')) stop()
      read(inner, 0, undefined, found)
      computed = true
      i = close + 1
      return
    }
    if (source[i + 1] === '(') {
      if (source[i + 2] === '(') stop()
      i = read(source, i + 2, ')', found)
      computed = true
      return
    }
    const name = /^\$(?:\{(\w+)\}|([A-Za-z_]\w*)|([?#$!]))/.exec(source.slice(i))
    if (name) {
      const value = VARIABLES[name[1] ?? name[2] ?? name[3] ?? ''] ?? stop()
      // A folder's name in the middle of a word is another path; `$PWD:h` is zsh's folder above.
      if (/[~./]/.test(value) && !/(?:^|[\s=:])$/.test(text)) stop()
      i += name[0].length
      if (/[:[]/.test(source[i] ?? '')) stop()
      text += value
      return
    }
    // A `$` before nothing it could start is a plain one.
    if (/^\$(?:["'{[\w@*-])/.test(source.slice(i))) stop()
    text += '$'
    i += 1
  }

  for (;;) {
    const c = source[i]
    if (c === undefined || /[\s;&|<>()]/.test(c)) break
    if (c === "'") {
      const close = source.indexOf("'", i + 1)
      if (close === -1) stop()
      text += source.slice(i + 1, close)
      i = close + 1
    } else if (c === '"') {
      i += 1
      while (source[i] !== '"') {
        const d = source[i]
        if (d === undefined) stop()
        else if (d === '$' && source[i + 1] === '"') {
          text += '$'
          i += 1
        } else if (d === '$' || d === '`') expand()
        else if (d === '\\' && /[$`"\\\n]/.test(source[i + 1] ?? '')) {
          if (source[i + 1] !== '\n') text += source[i + 1]
          i += 2
        } else {
          text += d
          i += 1
        }
      }
      i += 1
    } else if (c === '\\') {
      const next = source[i + 1]
      if (next === undefined) stop()
      if (next !== '\n') text += next
      i += 2
    } else if (c === '$' || c === '`') {
      expand()
    } else if (c === '{' || c === '}') {
      // `{a,b}` and `{1..3}` make several words; `HEAD@{1}` and `{}` are what they say.
      const [plain] = /^\{[\w-]*\}/.exec(source.slice(i)) ?? [stop()]
      text += plain
      i += plain.length
    } else {
      if (/[*?[]/.test(c)) glob = true
      text += c
      i += 1
    }
  }
  if (i === at) stop()
  return [{ text, glob, computed }, i]
}
