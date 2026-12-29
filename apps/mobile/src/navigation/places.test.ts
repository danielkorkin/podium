import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { PLACES } from './places'

const app = resolve(process.cwd(), 'app')
const src = resolve(process.cwd(), 'src')

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  )

/** `/projects/x/files` is `projects/[projectId]/files.tsx` or its `index.tsx`. */
function routeExists(href: string): boolean {
  const path = href.replace(/^\//, '')
  return [path, `(tabs)/${path}`].some(
    (at) => existsSync(join(app, `${at}.tsx`)) || existsSync(join(app, at, 'index.tsx')),
  )
}

it('gives every new screen a route', () => {
  const routes = files(app)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
  const without = Object.entries(PLACES)
    .filter(([name, place]) => 'soon' in place && !routes.includes(`placeholder('${name}')`))
    .map(([name]) => name)
  expect(without).toEqual([])
})

it('leads every entry row to a route that exists', () => {
  const rows = ['ProjectsScreen', 'ProjectScreen', 'PulseScreen', 'SettingsScreen'].flatMap(
    (name) =>
      [
        ...readFileSync(join(src, 'screens', `${name}.tsx`), 'utf8').matchAll(
          /place: '\w+', href: (?:'([^']+)'|at\('([^']+)'\))/g,
        ),
      ].map(([, href, inProject]) => href ?? `/projects/[projectId]/${inProject}`),
  )
  expect(rows.length).toBeGreaterThan(20)
  expect(rows.filter((href) => !routeExists(href))).toEqual([])
})
