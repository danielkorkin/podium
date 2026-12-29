import { asMachineId, type MachineId } from '@podium/model'
import {
  checkoutTopicId,
  type PreviewOpenAnswer,
  type PreviewOpenInput,
  type PreviewRunAnswer,
  type PreviewRunInput,
} from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PreviewView, typedPort } from './preview-view'

const M = asMachineId('m')
let held: Map<string, (state: unknown) => void>
let asked: PreviewOpenInput[]
let answers: (PreviewOpenAnswer | Error)[]
let ran: PreviewRunInput[]
let runAnswers: PreviewRunAnswer[]
let server: MachineId | undefined
let machinesMoved: () => void
let view: PreviewView

const opened = (viewId: string): PreviewOpenAnswer => ({
  ok: true,
  url: `http://${viewId}.localhost:4000/`,
  viewId,
  thisComputerOnly: true,
})
const say = (key: string, value: unknown) => held.get(key)?.({ status: 'value', value })
const PORTS = `checkout.ports ${checkoutTopicId(M, '/work')}`
const ready = (...ports: number[]) =>
  say(PORTS, {
    state: 'ready',
    ports: ports.map((port) => ({ port, source: 'session', addresses: [], process: 'node' })),
  })
const settle = () => new Promise((done) => setTimeout(done, 0))

beforeEach(() => {
  held = new Map()
  asked = []
  answers = []
  ran = []
  runAnswers = []
  server = M
  view = new PreviewView('/work', undefined, {
    hub: {
      subscribeTopic: ((kind: string, id: string, on: { onState(state: unknown): void }) => {
        held.set(`${kind} ${id}`, on.onState)
        return () => held.delete(`${kind} ${id}`)
      }) as never,
    },
    machines: {
      serverMachineId: () => server,
      subscribe: (changed) => {
        machinesMoved = changed
        return () => {}
      },
    },
    open: async (input) => {
      asked.push(input)
      const answer = answers.shift() ?? opened(`v${asked.length}`)
      if (answer instanceof Error) throw answer
      return answer
    },
    run: async (input) => {
      ran.push(input)
      return runAnswers.shift() ?? { state: 'none' }
    },
  })
})
afterEach(() => view.close())

describe('a preview pane', () => {
  it('lets the person choose among several apps', async () => {
    view.open()
    ready()
    expect(asked).toEqual([])
    ready(5173, 3000)
    expect(asked).toEqual([])
    view.show({ port: 3000, how: 'detected' })
    await settle()
    expect(view.shown?.viewId).toBe('v1')
    ready(5173)
    expect(asked).toEqual([{ machineId: 'm', root: '/work', port: 3000, how: 'detected' }])
    // Back at the list, nothing opens by itself.
    view.leave()
    await settle()
    ready(5173)
    expect(asked).toHaveLength(1)
    expect([...held.keys()]).toEqual([PORTS])
  })

  it('runs the project’s app once it is allowed, and shows it when it listens', async () => {
    const hash = 'a'.repeat(64)
    runAnswers = [
      { state: 'needs-approval', review: { hash } as never },
      { state: 'ready' },
      { state: 'ready' },
    ]
    view.open()
    ready(3000, 4000)
    await settle()
    expect(view.runnable).toBe('needs-approval')
    expect(view.review?.hash).toBe(hash)
    view.start(hash)
    await settle()
    expect(view.runnable).toBe('ready')
    expect(view.review).toBeUndefined()
    const app = { state: 'running', output: '' }
    const port = (number: number, source: string) => ({
      port: number,
      source,
      addresses: [],
      process: 'node',
    })
    say(PORTS, { state: 'ready', ports: [port(3000, 'session')], app })
    expect(asked).toEqual([])
    expect(view.app).toEqual(app)
    say(PORTS, { state: 'ready', ports: [port(5173, 'run-script'), port(3000, 'session')], app })
    expect(asked).toEqual([{ machineId: 'm', root: '/work', port: 5173, how: 'detected' }])
    view.stop()
    await settle()
    expect(ran.map(({ action, approve }) => [action, approve])).toEqual([
      ['read', undefined],
      ['start', hash],
      ['stop', undefined],
    ])
  })

  it('says why the project’s app cannot run', async () => {
    runAnswers = [{ state: 'invalid', error: 'bad file' }]
    view.open()
    await settle()
    expect([view.runProblem, view.runnable]).toEqual(['bad file', undefined])
  })

  it('opens the only app by itself', async () => {
    view.open()
    ready(5173)
    await settle()
    expect(asked).toEqual([{ machineId: 'm', root: '/work', port: 5173, how: 'detected' }])
  })

  it('holds the preview and the ports only while it is open', async () => {
    view.open()
    ready(5173)
    await settle()
    expect([...held.keys()]).toEqual([PORTS, 'preview.view v1'])
    view.close()
    expect(held.size).toBe(0)
    // Back again: the same choice, asked anew.
    view.open()
    await settle()
    expect(view.shown?.viewId).toBe('v2')
  })

  it('asks again when a preview ended, and says why there is none any more', async () => {
    view.open()
    view.show({ port: 1, how: 'typed' })
    await settle()
    say('preview.view v1', { state: 'open' })
    answers = [{ ok: false, reason: 'no-access', message: 'Not yours.' }]
    say('preview.view v1', { state: 'ended' })
    await settle()
    expect(asked).toHaveLength(2)
    expect(view.shown).toBeUndefined()
    expect(view.refused).toBe('Not yours.')
    expect(held.has('preview.view v1')).toBe(false)
  })

  it('does not ask for ever when each one ends at once', async () => {
    view.open()
    view.show({ port: 1, how: 'typed' })
    for (let turn = 1; turn < 6; turn++) {
      await settle()
      say(`preview.view v${turn}`, { state: 'ended' })
    }
    await settle()
    expect(asked).toHaveLength(2)
    expect(view.shown).toBeUndefined()
    view.reload()
    await settle()
    expect(view.shown?.viewId).toBe('v3')
  })

  it('says why a preview ended, and leaves opening it again to the person', async () => {
    view.open()
    view.show({ port: 1, how: 'typed' })
    await settle()
    say('preview.view v1', { state: 'open' })
    say('preview.view v1', { state: 'ended', message: 'Another preview was opened.' })
    await settle()
    expect(asked).toHaveLength(1)
    expect(view.shown).toBeUndefined()
    expect(view.refused).toBe('Another preview was opened.')
    view.reload()
    await settle()
    expect([view.shown?.viewId, view.refused]).toEqual(['v2', undefined])
  })

  it('gets a new address for each load of one that opens once', async () => {
    const once = (code: string): PreviewOpenAnswer => ({
      ...(opened('v') as Extract<PreviewOpenAnswer, { ok: true }>),
      url: `https://podium.example:8443/__podium/open#${code}`,
      oneUse: true,
    })
    answers = [once('a'), once('b'), once('c')]
    view.open()
    view.show({ port: 1, how: 'typed' })
    await settle()
    // Another browser's address leaves the one shown here alone.
    expect(await view.freshUrl()).toContain('#b')
    expect(view.shown?.url).toContain('#a')
    view.reload()
    await settle()
    expect(view.shown?.url).toContain('#c')
    expect(view.loads).toBe(0)
  })

  it('says why there is no new address for another browser', async () => {
    view.open()
    view.show({ port: 1, how: 'typed' })
    await settle()
    answers = [{ ok: false, reason: 'no-access', message: 'Not yours.' }]
    expect(await view.freshUrl()).toBeUndefined()
    expect([view.shown, view.refused]).toEqual([undefined, 'Not yours.'])
    view.reload()
    await settle()
    expect([view.shown?.viewId, view.refused]).toEqual(['v3', undefined])

    answers = [new Error('Podium is away.')]
    expect(await view.freshUrl()).toBeUndefined()
    expect(view.refused).toBe('Podium is away.')

    // The person went on to another port before the answer came.
    answers = [{ ok: false, reason: 'no-access', message: 'Not yours.' }, opened('next')]
    const late = view.freshUrl()
    view.show({ port: 2, how: 'typed' })
    expect(await late).toBeUndefined()
    await settle()
    expect([view.shown?.viewId, view.refused]).toEqual(['next', undefined])
  })

  it('waits for its machine, and loads the address again on reload', async () => {
    server = undefined
    view.open()
    view.show({ port: 1, how: 'typed' })
    expect(asked).toEqual([])
    server = M
    machinesMoved()
    await settle()
    expect(view.shown?.viewId).toBe('v1')
    view.reload()
    expect(view.loads).toBe(1)
    expect(asked).toHaveLength(1)
  })
})

it('reads a port a person types', () => {
  for (const text of ['3000', ' :3000 ', 'localhost:3000', 'http://127.0.0.1:3000/a?b'])
    expect(typedPort(text), text).toBe(3000)
  for (const text of ['', '0', '65536', 'app', 'https://example.com:3000', '3000x'])
    expect(typedPort(text), text).toBeUndefined()
  vi.restoreAllMocks()
})
