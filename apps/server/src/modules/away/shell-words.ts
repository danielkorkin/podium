/**
 * A SHELL COMMAND TAKEN APART (POD-248), for the rule that says which ones are ordinary
 * (`shell.ts`). Pure, and on purpose very little of a shell: whatever is not in this list is not
 * read, and the command then counts as hard to undo.
 *
 * - Simple commands between newlines, `;`, `&&`, `||` and `|`. No group, loop, function, `&`,
 *   `$( )` or backtick.
 * - Words of plain characters, `'…'`, and `"…"`. Of the variables only `$HOME` and `$?`.
 * - `>`, `>>`, `2>`, `2>&1` and `>&2`. No input from a file.
 * - One heredoc, when it is the whole rest of a single command; and Claude Code's own way to give
 *   a commit its message, `-m "$(cat <<'EOF' … )"`, at the very end.
 *
 * Bash and zsh must agree on all of it, whatever options the person's shell has on. That is why
 * `{`, `}`, `^`, `!`, `\`, `=name` and `<` are not read outside quotes.
 */

export interface Word {
  /** As the program gets it: the quotes gone, `$HOME` as `~`. */
  readonly text: string
  /** It holds an unquoted `*`, `?` or `[`, so the shell may make several words of it. */
  readonly glob: boolean
}

export interface SimpleCommand {
  /** What stands before the program (`A=1`), the program, and its arguments. */
  readonly words: readonly Word[]
  /** The files its output goes to. */
  readonly writes: readonly Word[]
  /** It gets a text of its own to read. */
  readonly heredoc: boolean
}

/** No input may take the server's time. */
const LONGEST = 4096
const MOST_PARTS = 20

/** The commit message ends the command. The `)` in it are paired and stand beside no quote: an old
 *  bash (macOS has one) counts them without knowing what a heredoc is. */
const MESSAGE = /^"\$\(cat <<'(\w+)'\n([\s\S]*)\n\1\n\)"\s*$/
function isPlainMessage(mark: string, body: string): boolean {
  // The first such line ends the text, and what follows it would run.
  if (body.split('\n').some((line) => line.startsWith(mark))) return false
  if (!/[()]/.test(body)) return true
  let open = 0
  for (const c of body) {
    if (c === '(') open += 1
    if (c === ')') open -= 1
    if (open < 0) return false
  }
  return open === 0 && !/['"`\\#]/.test(body)
}

/** Every simple command in it, in order, or undefined when one part cannot be read surely. */
export function readShell(source: string): readonly SimpleCommand[] | undefined {
  if (source.length > LONGEST) return undefined
  // A control character shows as nothing and may end a line.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is looked for.
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(source)) return undefined

  const found: SimpleCommand[] = []
  let words: Word[] = []
  let writes: Word[] = []
  /** After `&&`, `||` or `|` another command must follow. */
  let owed = false
  const finish = (heredoc = false): void => {
    if (words.length + writes.length > 0) found.push({ words, writes, heredoc })
    words = []
    writes = []
  }

  let i = 0
  while (i < source.length) {
    if (found.length > MOST_PARTS) return undefined
    const rest = source.slice(i, i + 5)
    const isEmpty = words.length + writes.length === 0
    const isApart = i === 0 || /\s/.test(source[i - 1] as string)
    if (/^[ \t]/.test(rest)) i += 1
    else if (rest.startsWith('\\\n') && isApart) i += 2
    else if (rest.startsWith('\n')) {
      if (!isEmpty) finish()
      i += 1
    } else if (rest.startsWith('#') && isEmpty) {
      const [comment] = /^#[\w .,:/-]*(?=\n|$)/.exec(source.slice(i)) ?? []
      if (comment === undefined) return undefined
      i += comment.length
    } else if (/^(?:&&|\|\||\|(?!&)|;(?!;))/.test(rest)) {
      if (isEmpty) return undefined
      finish()
      owed = rest[0] !== ';'
      i += /^(?:&&|\|\|)/.test(rest) ? 2 : 1
    } else if (/^(?:2>&1|1?>&2)(?![^\s;|&])/.test(rest) && isApart) {
      i += rest.startsWith('>') ? 3 : 4
    } else if (/^[12]?>>?(?![>&|!])/.test(rest) && isApart) {
      i += (/^[12]?>>?/.exec(rest)?.[0] as string).length
      while (source[i] === ' ') i += 1
      const read = readWord(source, i)
      if (!read) return undefined
      writes.push(read.word)
      i = read.end
    } else if (rest.startsWith('<<')) {
      if (found.length > 0 || isEmpty || !isWholeRest(source.slice(i))) return undefined
      finish(true)
      return found
    } else if (rest.startsWith('"$(')) {
      const message = MESSAGE.exec(source.slice(i))
      if (
        !message ||
        !isPlainMessage(message[1] as string, message[2] as string) ||
        !isMessageOf(words)
      )
        return undefined
      words.push({ text: 'message', glob: false })
      finish()
      return found
    } else {
      const read = readWord(source, i)
      if (!read) return undefined
      words.push(read.word)
      owed = false
      i = read.end
    }
  }
  finish()
  return owed || found.length > MOST_PARTS ? undefined : found
}

/** `<<'EOF'` with the text up to `EOF`, and nothing after it. */
function isWholeRest(rest: string): boolean {
  const [, quote, mark, body] = /^<<(['"]?)(\w+)\1\n([\s\S]*)$/.exec(rest) ?? []
  if (mark === undefined || body === undefined) return false
  const lines = body.replace(/\n+$/, '').split('\n')
  // Without quotes round the mark the shell looks for commands in the text.
  return lines.indexOf(mark) === lines.length - 1 && (quote !== '' || !/[$`\\]/.test(body))
}

const isMessageOf = (words: readonly Word[]): boolean =>
  words[0]?.text === 'git' &&
  words[1]?.text === 'commit' &&
  /^(?:-a?m|--message)$/.test(words.at(-1)?.text ?? '')

/** One word, and where it ends; undefined when it cannot be read or is none. */
function readWord(source: string, at: number): { word: Word; end: number } | undefined {
  let text = ''
  let glob = false
  let i = at
  /** `$HOME` before the rest of a path, `$?`, or a `$` that is only itself. */
  const variable = (): boolean => {
    const [name] = /^\$(?:HOME\b|\{HOME\}|\?)/.exec(source.slice(i, i + 8)) ?? []
    if (name === '$?') {
      // zsh takes a `[` behind it for a part of the value.
      if (!/^["\s;|.,]?$/.test(source[i + 2] ?? '')) return false
      text += '0'
    } else if (name) {
      if (text !== '' || !/^["/\s;|]?$/.test(source[i + name.length] ?? '')) return false
      text += '~'
    } else return false
    i += name.length
    return true
  }

  for (; i < source.length; ) {
    const c = source[i] as string
    if (/[\s;|&>]/.test(c)) break
    if (c === "'") {
      const close = source.indexOf("'", i + 1)
      if (close === -1) return undefined
      text += source.slice(i + 1, close)
      i = close + 1
    } else if (c === '"') {
      for (i += 1; source[i] !== '"'; ) {
        const d = source[i]
        if (d === undefined || d === '`') return undefined
        if (d === '$' && /^["| ]$/.test(source[i + 1] ?? '')) {
          text += d
          i += 1
        } else if (d === '$') {
          if (!variable()) return undefined
        } else if (d === '\\' && /^[$`"\\\n]$/.test(source[i + 1] ?? '')) {
          if (source[i + 1] === '\n') return undefined
          text += source[i + 1]
          i += 2
        } else {
          text += d
          i += 1
        }
      }
      i += 1
    } else if (c === '$') {
      if (!variable()) return undefined
    } else if (c === '~') {
      // A home at the front; `HEAD~1` in the middle. `~name`, `=~` and `:~` are other places.
      if (i === at ? !/^[/\s;|]?$/.test(source[i + 1] ?? '') : !/\w/.test(source[i - 1] as string))
        return undefined
      text += c
      i += 1
    } else if (/[*?[\]]/.test(c)) {
      glob = true
      text += c
      i += 1
    } else if (/[\w./:@%+,-]/.test(c) || (c === '=' && i > at)) {
      text += c
      i += 1
    } else return undefined
  }
  return i === at ? undefined : { word: { text, glob }, end: i }
}
