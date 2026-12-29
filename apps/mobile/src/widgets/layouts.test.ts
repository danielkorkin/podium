// @vitest-environment node
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import type { AllWorkProps } from './all-work-props'

/**
 * Runs the layouts the way the widget extension does: as the text the app's Babel config makes of
 * them, with nothing but @expo/ui in reach. A name from outside the function leaves the card
 * empty on the phone, and nothing else would say so.
 */
const from = (path: string) => createRequire(realpathSync(path))
const app = from(resolve(import.meta.dirname, '../../package.json'))
const expo = from(app.resolve('expo/package.json'))
const babel = from(expo.resolve('@expo/metro-config'))('@babel/core')

interface View {
  type: string
  props: {
    modifiers?: { $type: string; value: unknown }[]
    children?: unknown
    [k: string]: unknown
  }
}
type Layout = (props: unknown, environment: unknown) => Record<string, View | string>

function layoutOf(file: string): Layout {
  const filename = resolve(import.meta.dirname, file)
  const source = readFileSync(filename, 'utf8')
  const { code } = babel.transformSync(source, {
    filename,
    cwd: resolve(import.meta.dirname, '../..'),
    caller: { name: 'metro', bundler: 'metro', platform: 'ios', engine: 'hermes', isDev: false },
  })
  const text = /=\s*(`function(?:\\[\s\S]|[^`\\])*`)/.exec(code)?.[1]
  if (!text) throw new Error(`${file}: no compiled widget`)
  const imported = (module: string) =>
    (source.match(new RegExp(`import \\{([^}]*)\\} from '${module}'`))?.[1] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  const jsx = (type: string, props: View['props']): View => ({ type, props })
  const scope: Record<string, unknown> = { _jsx: jsx, _jsxs: jsx, encodeURIComponent }
  for (const name of imported('@expo/ui/swift-ui')) scope[name] = name
  for (const name of imported('@expo/ui/swift-ui/modifiers'))
    scope[name] = (value: unknown) => ({ $type: name, value })
  scope.shapes = { capsule: () => 'capsule', circle: () => 'circle' }
  return vm.runInNewContext(`(${vm.runInNewContext(text)})`, scope)
}

/** What a view shows, in reading order. */
function shown(view: unknown): string[] {
  if (Array.isArray(view)) return view.flatMap(shown)
  if (!view || typeof view !== 'object') return []
  const { type, props } = view as View
  if (type === 'Text')
    return [props.dateStyle ? `<${props.dateStyle}>` : [props.children].flat().join('')]
  if (type === 'Image') return props.systemName ? [`<${props.systemName}>`] : []
  return shown(props.children)
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const needs: NonNullable<AllWorkProps['needs']> = {
  sessionId: 's/1',
  issueId: null,
  title: 'Merge edits',
  kind: 'question',
  text: 'Keep the edit?',
  since: minutesAgo(49),
}
const top: NonNullable<AllWorkProps['top']> = {
  issueId: 'i1',
  ref: 'AUR-1',
  title: 'Offline sync',
  done: 1,
  waiting: 1,
  working: 1,
  total: 4,
}
const base: AllWorkProps = {
  v: 1,
  serverId: 'server',
  working: 2,
  waiting: 3,
  needs,
  top,
  updatedAt: minutesAgo(0),
}

describe('the Live Activity', () => {
  const layout = layoutOf('AllWork.tsx')
  const card = (props: Partial<AllWorkProps>, isStale = false) =>
    layout({ ...base, ...props }, { colorScheme: 'light', isStale })

  it('says how many wait, what the first one asks and how far its task is', () => {
    const view = card({})
    expect(shown(view.banner)).toEqual([
      '3 need you',
      '· 2 working',
      '<timer>',
      'Keep the edit?',
      'Offline sync',
      '1 of 4 done',
    ])
    expect(shown(view.compactTrailing)).toEqual(['3'])
    expect(shown(view.minimal)).toEqual(['3'])
    expect(view.url).toBe('podium://session/s%2F1')
  })

  it('names nothing on a private phone', () => {
    const view = card({
      waiting: 1,
      needs: { ...needs, title: null, text: null },
      top: { ...top, ref: null, title: null },
    })
    expect(shown(view.banner)).toEqual([
      '1 needs you',
      '· 2 working',
      '<timer>',
      'An agent needs you',
      '1 of 4 done',
    ])
  })

  it('shows the task when nothing waits, and opens it', () => {
    const view = card({ waiting: 0, needs: null })
    expect(shown(view.banner)).toEqual(['2 working', 'Offline sync', 'AUR-1', '1 of 4 done'])
    expect(shown(view.compactTrailing)).toEqual(['2'])
    expect(view.url).toBe('podium://issue/i1')
  })

  it('marks an error and an offer by shape as well as color', () => {
    expect(shown(card({ needs: { ...needs, kind: 'error' } }).banner)).toContain(
      '<exclamationmark.triangle.fill>',
    )
    expect(shown(card({ needs: { ...needs, kind: 'offer' } }).banner)).toContain(
      '<checkmark.circle.fill>',
    )
  })

  it('has no bar and no empty line without a task or a known wait', () => {
    const view = card({ working: 0, waiting: 1, top: null, needs: { ...needs, since: null } })
    expect(shown(view.banner)).toEqual(['1 needs you', 'Keep the edit?', 'Merge edits'])
    expect(view.url).toBe('podium://session/s%2F1')
  })

  it('stops counting and gives the time of the last update once it is out of date', () => {
    expect(shown(card({}, true).banner)).toEqual([
      '3 need you',
      '· 2 working',
      'Last update',
      '<time>',
      'Keep the edit?',
      'Offline sync',
      '1 of 4 done',
    ])
  })

  it('says all done, and still opens the app with nothing to show', () => {
    const quiet = { working: 0, waiting: 0, needs: null }
    const done = { ...top, done: 4, waiting: 0, working: 0 }
    expect(shown(card({ ...quiet, top: done }).banner)).toContain('All done')
    const empty = card({ ...quiet, top: null })
    expect(shown(empty.banner)).toEqual([
      'All done',
      '<checkmark.circle.fill>',
      'Nothing needs you',
    ])
    expect(empty.url).toBe('podium://')
  })
})

it('draws the placeholder widget', () => {
  const view = layoutOf('WorkWidget.tsx')({}, {}) as unknown as View
  expect(shown(view)).toEqual(['Podium', 'Open the app to see your work'])
})
