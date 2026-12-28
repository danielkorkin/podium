import type { StatusEntry } from '@/features/git/git-panel'

/** Git quotes a path with special characters: C escapes, and bytes of UTF-8 as octal. */
function unquote(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"') || path.length < 2) return path
  const bytes: number[] = []
  const escapes: Record<string, number> = { t: 9, n: 10, r: 13, a: 7, b: 8, f: 12, v: 11 }
  const body = path.slice(1, -1)
  for (const [part, octal, letter] of body.matchAll(/\\([0-7]{3})|\\(.)|[^\\]+/gs)) {
    if (octal !== undefined) bytes.push(Number.parseInt(octal, 8))
    else if (letter !== undefined && letter in escapes) bytes.push(escapes[letter] as number)
    else bytes.push(...new TextEncoder().encode(letter ?? part))
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}
const named = (raw: string | undefined, side: 'a' | 'b'): string | undefined => {
  if (raw === undefined) return undefined
  // Git ends a path that has a space with a tab.
  const path = unquote(raw.replace(/\t$/, ''))
  return path === '/dev/null' ? undefined : path.startsWith(`${side}/`) ? path.slice(2) : path
}

export interface PullDiff {
  readonly entries: StatusEntry[]
  readonly sources: Record<string, string>
}

/** A whole diff as git prints it, cut into the files the diff reader shows. */
export function splitPullDiff(diff: string): PullDiff {
  const entries: StatusEntry[] = []
  const sources: Record<string, string> = {}
  // Inside a hunk every line starts with a sign or a space, so only a file starts this way.
  for (const file of diff.split(/^(?=diff --git )/m)) {
    if (!file.startsWith('diff --git ')) continue
    const hunk = file.search(/^@@ /m)
    const head = hunk < 0 ? file : file.slice(0, hunk)
    const line = (prefix: string) =>
      head
        .split('\n')
        .find((text) => text.startsWith(prefix))
        ?.slice(prefix.length)
    const renamedFrom = line('rename from ')
    // A binary or mode-only change has no ---/+++ lines; both sides then name one path.
    const header = line('diff --git ') ?? ''
    const same = /^(?:"a\/(.+)" "b\/\1"|a\/(.+) b\/\2)$/.exec(header)
    const path =
      (renamedFrom === undefined ? undefined : unquote(line('rename to ') ?? '')) ??
      named(line('+++ '), 'b') ??
      named(line('--- '), 'a') ??
      (same ? unquote(same[1] === undefined ? (same[2] ?? '') : `"${same[1]}"`) : header)
    if (!path || Object.hasOwn(sources, path)) continue
    sources[path] = file
    entries.push({
      x:
        renamedFrom !== undefined
          ? 'R'
          : line('new file mode ') !== undefined
            ? 'A'
            : line('deleted file mode ') !== undefined
              ? 'D'
              : 'M',
      y: ' ',
      path,
      untracked: false,
      committed: true,
      ...(renamedFrom === undefined ? {} : { renamedFrom: unquote(renamedFrom) }),
    })
  }
  return { entries, sources }
}
