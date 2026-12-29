// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const app = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8')).expo

it('declares every widget the app registers, under the same name', () => {
  // A name that differs builds fine and shows an error in place of the widget.
  const [, options] = app.plugins.find((plugin: unknown) =>
    Array.isArray(plugin) ? plugin[0] === 'expo-widgets' : false,
  )
  const source = readFileSync(resolve(import.meta.dirname, 'WorkWidget.tsx'), 'utf8')
  for (const { name } of options.widgets) expect(source).toContain(`createWidget('${name}'`)
})
