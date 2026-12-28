/** What a `SKILL.md` says of itself, read without a YAML parser. */

/** `name` and `description` from a `SKILL.md` head; anything unreadable is left out. */
export function skillFrontmatter(text: string): { name?: string; description?: string } {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1]
  if (front === undefined) return {}
  const out: { name?: string; description?: string } = {}
  const lines = front.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const field = /^(name|description):(?:\s+(.*))?$/.exec(lines[i] as string)
    if (!field) continue
    const first = (field[2] ?? '').trim()
    // A block (`>`, `|`) or a value that goes on in the indented lines below.
    const more: string[] = []
    while (i + 1 < lines.length && /^(?:\s+\S|\s*$)/.test(lines[i + 1] as string)) {
      i += 1
      more.push((lines[i] as string).trim())
    }
    const head = /^[>|][+-]?\d*$/.test(first) ? '' : first
    const value = unquoted([head, ...more].filter(Boolean).join(' '))
    if (value) out[field[1] as 'name' | 'description'] = value
  }
  return out
}

function unquoted(value: string): string {
  if (value.length < 2) return value
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'")
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      return String(JSON.parse(value))
    } catch {
      return value.slice(1, -1)
    }
  }
  return value.replace(/\s+#.*$/, '')
}
