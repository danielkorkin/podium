/**
 * THE TABLES OF A TOML FILE AND THEIR SIMPLE VALUES, for reading which servers and plugins a
 * config names. Not a TOML parser: it knows headers, and `key = value` where the value is a
 * boolean, a string or a one-line array of strings. A value of another shape reads as `null`,
 * so a caller can tell "there" from "absent" without being handed something half-read.
 */
export type TomlValue = string | boolean | string[] | null

export interface TomlTable {
  path: string[]
  values: Record<string, TomlValue>
}

/** `a."b.c".d` as its parts, or undefined when it is not a key. */
function keyParts(text: string): string[] | undefined {
  const parts: string[] = []
  let rest = text.trim()
  while (rest) {
    const match = /^(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*(?:\.\s*|$)/.exec(rest)
    if (!match) return undefined
    parts.push(match[1] !== undefined ? unescaped(match[1]) : (match[2] ?? match[3] ?? ''))
    rest = rest.slice(match[0].length)
  }
  return parts.length > 0 ? parts : undefined
}

function unescaped(text: string): string {
  try {
    return JSON.parse(`"${text}"`) as string
  } catch {
    return text
  }
}

function readValue(text: string): TomlValue {
  const value = text.trim()
  if (/^true\b/.test(value)) return true
  if (/^false\b/.test(value)) return false
  const basic = /^"((?:[^"\\]|\\.)*)"/.exec(value)
  if (basic && !value.startsWith('"""')) return unescaped(basic[1] ?? '')
  const literal = /^'([^']*)'/.exec(value)
  if (literal && !value.startsWith("'''")) return literal[1] ?? ''
  if (value.startsWith('[')) {
    const items = value.match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) ?? []
    return items.map((item) => (item[0] === '"' ? unescaped(item.slice(1, -1)) : item.slice(1, -1)))
  }
  return null
}

export function tomlTables(body: string): TomlTable[] {
  const tables: TomlTable[] = [{ path: [], values: {} }]
  let current = tables[0] as TomlTable
  let closing: string | undefined
  let array: { key: string; text: string } | undefined
  for (const line of body.split(/\r?\n/)) {
    if (closing !== undefined) {
      if (line.includes(closing)) closing = undefined
      continue
    }
    if (array) {
      array.text += line
      if (!/\]\s*(?:#.*)?$/.test(line)) continue
      current.values[array.key] = readValue(array.text)
      array = undefined
      continue
    }
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const header = /^\[(?!\[)(.+)\]\s*(?:#.*)?$/.exec(trimmed)
    if (header) {
      const path = keyParts(header[1] ?? '')
      current = { path: path ?? [''], values: {} }
      tables.push(current)
      continue
    }
    if (trimmed.startsWith('[[')) {
      current = { path: [''], values: {} }
      continue
    }
    const equals = /^((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^=#"'])+)=(.*)$/.exec(trimmed)
    if (!equals) continue
    const path = keyParts(equals[1] ?? '')
    if (!path) continue
    const raw = (equals[2] ?? '').trim()
    for (const quotes of ['"""', "'''"]) {
      if (raw.startsWith(quotes) && !raw.slice(3).includes(quotes)) closing = quotes
    }
    const key = path.join('.')
    if (raw.startsWith('[') && !/\]\s*(?:#.*)?$/.test(raw)) array = { key, text: raw }
    else current.values[key] = readValue(raw)
  }
  return tables
}
