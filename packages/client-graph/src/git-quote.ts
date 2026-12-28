/** A path as git prints it: C-quoted when it holds a special or non-ASCII character. */
const NAMED: Record<string, string> = {
  a: '\x07',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
}

export function unquotePath(path: string): string {
  if (!(path.startsWith('"') && path.endsWith('"') && path.length >= 2)) return path
  return path.slice(1, -1).replace(/(?:\\[0-3][0-7]{2})+|\\(.)/g, (found, char?: string) => {
    if (char !== undefined) return NAMED[char] ?? char
    // A run of octal escapes is the UTF-8 bytes of one or more characters.
    const bytes = found
      .split('\\')
      .slice(1)
      .map((octal) => `%${Number.parseInt(octal, 8).toString(16).padStart(2, '0')}`)
    try {
      return decodeURIComponent(bytes.join(''))
    } catch {
      return found
    }
  })
}
