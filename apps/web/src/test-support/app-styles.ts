/**
 * The app's own stylesheet as one string, for tests that check a rule.
 *
 * `styles.css` is only a list of imports (one file per area). This joins those
 * files in that same order, so a test sees what the browser cascades.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const sourceRoot = resolve(import.meta.dirname, '..')

/** Paths relative to `src`, in cascade order. */
export function appStyleFiles(): string[] {
  const entry = readFileSync(join(sourceRoot, 'styles.css'), 'utf8')
  return [...entry.matchAll(/^@import '\.\/(.+?)';$/gm)].map((match) => match[1] ?? '')
}

export function readAppStyles(): string {
  return appStyleFiles()
    .map((file) => readFileSync(join(sourceRoot, file), 'utf8'))
    .join('\n')
}
