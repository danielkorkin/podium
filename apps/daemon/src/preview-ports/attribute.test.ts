import { describe, expect, it } from 'vitest'
import { type CheckoutHints, type PodiumProcesses, PortAttribution } from './attribute'
import type { Listener, ProcessDetail, ProcessRow } from './snapshot'

const SESSION = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const session = (sessionId: string, agent = true) => ({
  sessionId,
  agent,
  labels: [`podium-${sessionId}`],
})

// The supervisor (10) runs the server (11) and this daemon (12). Each podium-host was let go.
const PROCESSES: ProcessRow[] = [
  { pid: 10, ppid: 1, name: 'podium-cli' },
  { pid: 11, ppid: 10, name: 'bun' },
  { pid: 12, ppid: 10, name: 'bun' },
  { pid: 20, ppid: 1, name: 'podium-host' },
  { pid: 21, ppid: 20, name: 'claude' },
  { pid: 22, ppid: 21, name: 'zsh' },
  { pid: 23, ppid: 22, name: 'node' },
  { pid: 30, ppid: 1, name: 'podium-host' },
  { pid: 31, ppid: 30, name: 'node' },
  { pid: 32, ppid: 31, name: 'node' },
  { pid: 40, ppid: 1, name: 'node' },
  { pid: 41, ppid: 1, name: 'node' },
  { pid: 50, ppid: 1, name: 'podium-host' },
  { pid: 51, ppid: 50, name: 'sh' },
  { pid: 52, ppid: 51, name: 'node' },
]
const HOSTS: [number, ProcessDetail][] = [
  [20, { command: `podium-host create --socket /s/podium-${SESSION}.sock` }],
  [30, { command: `podium-host create --socket /s/podium-${OTHER}.sock` }],
  [50, { command: 'podium-host create --socket /s/podium-run-1.sock' }],
]
const PODIUM: PodiumProcesses = {
  pids: [12, 10],
  ports: new Set([18_787]),
  agentPrograms: new Set(['claude']),
  sessions: [session(SESSION), session(OTHER)],
}
const CHECKOUT: CheckoutHints = {
  runScripts: [{ labels: ['podium-run-1'] }],
  sessionIds: new Set([SESSION]),
  holds: (cwd) => cwd.startsWith('/work'),
}

const on = (pid: number | undefined, port: number, address = '127.0.0.1'): Listener => ({
  port,
  address,
  ...(pid === undefined ? {} : { pid }),
})
const attribution = (
  listeners: Listener[],
  details: [number, ProcessDetail][] = [],
  podium = PODIUM,
) =>
  new PortAttribution(
    { listeners, processes: PROCESSES, details: new Map([...HOSTS, ...details]) },
    podium,
  )
const found = (listeners: Listener[], details: [number, ProcessDetail][] = [], podium = PODIUM) =>
  attribution(listeners, details, podium)
    .ports(CHECKOUT)
    .map(({ port, source }) => [port, source])

describe('whose port it is', () => {
  it('orders run script, then session, then working folder', () => {
    expect(
      found(
        [on(40, 3000), on(23, 5173), on(52, 8080)],
        [
          [40, { cwd: '/work/apps/web' }],
          [23, { cwd: '/work' }],
          [52, { cwd: '/work' }],
        ],
      ),
    ).toEqual([
      [8080, 'run-script'],
      [5173, 'session'],
      [3000, 'directory'],
    ])
  })

  it('leaves out a stranger, and a session of another checkout', () => {
    expect(found([on(40, 3000), on(32, 3001), on(undefined, 3002)], [[40, { cwd: '/x' }]])).toEqual(
      [],
    )
  })

  it("finds a detached server by its session's id, and by the session's cgroup", () => {
    expect(
      found(
        [on(40, 3000), on(41, 3001)],
        [
          [40, { sessionId: SESSION }],
          [41, { cgroup: '/user.slice/podium-a.scope/child' }],
        ],
        { ...PODIUM, sessions: [{ ...session(SESSION), scopeUnit: 'podium-a.scope' }] },
      ),
    ).toEqual([
      [3000, 'session'],
      [3001, 'session'],
    ])
  })

  it("does not take a session id from another program's command line as proof", () => {
    // An agent's prompt can name any session; only a podium-host's own command counts.
    expect(found([on(40, 3000)], [[40, { command: `node x podium-${SESSION}.sock` }]])).toEqual([])
  })

  it('follows a direct child of the daemon as the session it is, not as Podium', () => {
    const processes = [
      ...PROCESSES,
      { pid: 60, ppid: 12, name: 'bash' },
      { pid: 61, ppid: 60, name: 'node' },
    ]
    const read = new PortAttribution(
      { listeners: [on(61, 3000)], processes, details: new Map(HOSTS) },
      { ...PODIUM, sessions: [{ sessionId: SESSION, agent: false, labels: [], pid: 60 }] },
    )
    expect(read.ports(CHECKOUT).map(({ port }) => port)).toEqual([3000])
  })
})

describe('which address reaches it', () => {
  it('follows an app this daemon started as the project’s, in whichever checkout', () => {
    const app = { labels: [], pid: 60 }
    const machine = new PortAttribution(
      {
        listeners: [on(61, 5173), on(12, 4000)],
        processes: [
          ...PROCESSES,
          { pid: 60, ppid: 12, name: 'sh' },
          { pid: 61, ppid: 60, name: 'node' },
        ],
        details: new Map(),
      },
      { ...PODIUM, apps: [app] },
    )
    expect(machine.ports({ ...CHECKOUT, runScripts: [app] })).toMatchObject([
      { port: 5173, source: 'run-script' },
    ])
    expect(machine.ports({ ...CHECKOUT, runScripts: [] })).toEqual([])
    expect([machine.refusal(5173), machine.refusal(4000)]).toEqual([undefined, 'podium'])
  })

  it('lists the loopback addresses the app answers on', () => {
    const addresses = (...listeners: Listener[]) =>
      attribution(listeners).ports(CHECKOUT)[0]?.addresses
    expect(addresses(on(23, 3000, '127.0.0.1'))).toEqual(['127.0.0.1'])
    expect(addresses(on(23, 3000, '::1'))).toEqual(['::1'])
    expect(addresses(on(23, 3000, '0.0.0.0'))).toEqual(['127.0.0.1'])
    expect(addresses(on(23, 3000, '::'))).toEqual(['127.0.0.1', '::1'])
    // Only on the network: the machine connects to loopback alone.
    expect(addresses(on(23, 3000, '192.168.1.4'))).toBeUndefined()
  })

  it("leaves out the address another task's app answers on", () => {
    const [port] = attribution([on(23, 3000, '::1'), on(32, 3000, '127.0.0.1')]).ports(CHECKOUT)
    expect(port?.addresses).toEqual(['::1'])
    const [other] = attribution([on(23, 3000, '127.0.0.1'), on(32, 3000, '::1')]).ports(CHECKOUT)
    expect(other?.addresses).toEqual(['127.0.0.1'])
    // The exact listener is the one reached, not ours on every address.
    expect(attribution([on(23, 3000, '0.0.0.0'), on(32, 3000)]).ports(CHECKOUT)).toEqual([])
  })

  it('refuses a socket shared with a stranger', () => {
    expect(found([on(23, 3000), on(32, 3000)])).toEqual([])
    expect(found([on(23, 3000), on(22, 3000)])).toEqual([[3000, 'session']])
  })
})

describe('what is never offered', () => {
  const inWork = { cwd: '/work' }
  it("Podium's own ports", () => {
    const read = attribution(
      [on(11, 9000), on(12, 45_777), on(41, 18_787)],
      [
        [11, inWork],
        [12, inWork],
        [41, inWork],
      ],
    )
    expect(read.ports(CHECKOUT)).toEqual([])
    for (const port of [9000, 45_777, 18_787]) expect(read.refusal(port)).toBe('podium')
  })

  it('another Podium instance run from a checkout, which is a plain `bun` process', () => {
    const command = 'bun --conditions=@podium/source /work/scripts/cli.ts sync-process'
    const read = attribution([on(41, 8123)], [[41, { ...inWork, command }]])
    expect(read.refusal(8123)).toBe('podium')
    expect(read.ports(CHECKOUT)).toEqual([])
    // The checkout's own web dev server is an app like any other.
    const web = attribution([on(41, 5173)], [[41, { ...inWork, command: 'node vite' }]])
    expect(web.refusal(5173)).toBeUndefined()
  })

  it("an agent's own listeners, but not a shell's own process", () => {
    const listeners = [on(21, 4096), on(31, 4097)]
    expect(attribution(listeners).refusal(4096)).toBe('agent')
    // An agent that runs as `node` is known by its place under the podium-host.
    expect(attribution(listeners).refusal(4097)).toBe('agent')
    const shell = { ...PODIUM, sessions: [session(SESSION), session(OTHER, false)] }
    expect(attribution(listeners, [], shell).refusal(4097)).toBeUndefined()
  })

  it('debugger ports, while the same app keeps its own port', () => {
    const debug = (detail: ProcessDetail, ...ports: number[]) =>
      found(
        ports.map((port) => on(23, port)),
        [[23, detail]],
      ).map(([port]) => port)
    expect(debug({ command: 'node server.js' }, 3000, 9229, 9230, 9222)).toEqual([3000])
    expect(debug({ command: 'node --inspect=0.0.0.0:7000 server.js' }, 3000, 7000)).toEqual([3000])
    expect(debug({ command: 'node --inspect-brk=7000 server.js' }, 3000, 7000)).toEqual([3000])
    expect(debug({ debugOptions: 'NODE_OPTIONS=--inspect=7000' }, 3000, 7000)).toEqual([3000])
    expect(debug({ command: 'bun --inspect server.ts' }, 3000, 6499)).toEqual([3000])
    expect(debug({ command: 'bun --inspect=ws://localhost:7000/x a.ts' }, 3000, 7000)).toEqual([
      3000,
    ])
    expect(debug({ command: 'chrome --remote-debugging-port=7000' }, 7000)).toEqual([])
    expect(debug({ command: 'python -m debugpy --listen 5678 app.py' }, 5678, 8000)).toEqual([8000])
    expect(
      debug(
        { command: 'java -agentlib:jdwp=transport=dt_socket,server=y,address=*:5005 -jar a' },
        5005,
        8080,
      ),
    ).toEqual([8080])
    // The system picks the debugger's port: nothing tells the two apart, so neither is offered.
    expect(debug({ command: 'node --inspect=0 server.js' }, 3000, 51_000)).toEqual([])
    expect(debug({ command: 'node server.js --inspector-theme=dark' }, 3000)).toEqual([3000])
  })
})
