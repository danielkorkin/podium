/**
 * WHOSE PORT IS IT (live previews, POD-26). Pure: the machine's facts in, the ports of one
 * checkout out.
 *
 * Order of trust: the project's run script, a session of this checkout (its process tree, its
 * cgroup, or the session id in a detached process's environment), then a working folder inside
 * the checkout. Never offered, whichever of these holds: Podium's own ports, an agent's own
 * listeners (an agent's server takes prompts from whoever reaches it) and debugger ports.
 */
import { PREVIEW_PORT_SOURCES, type PreviewPort, type PreviewPortSource } from '@podium/protocol'
import { isDebuggerPort } from './debugger-ports'
import type { Listener, ProcessDetail, ProcessRow } from './snapshot'

/** How to find the processes of something Podium started. */
export interface ProcessHint {
  /** Durable labels: each names the socket of the podium-host that holds the process. */
  readonly labels: readonly string[]
  readonly pid?: number
  readonly scopeUnit?: string
}

export interface SessionHint extends ProcessHint {
  readonly sessionId: string
  /** False for a plain shell, whose own process is the person's, not an agent. */
  readonly agent: boolean
}

export interface PodiumProcesses {
  /** This daemon, and its parent when Podium's supervisor started it. */
  readonly pids: readonly number[]
  /** Ports known by number: the server's, when it runs on this machine. */
  readonly ports: ReadonlySet<number>
  /** Program names of the agents Podium runs. */
  readonly agentPrograms: ReadonlySet<string>
  readonly sessions: readonly SessionHint[]
  /** Every app this daemon started with a project's `run` command: its child, and not Podium's. */
  readonly apps?: readonly ProcessHint[]
}

export interface MachinePorts {
  readonly listeners: readonly Listener[]
  readonly processes: readonly ProcessRow[]
  readonly details: ReadonlyMap<number, ProcessDetail>
}

export type RefusedPort = 'podium' | 'agent' | 'debugger'

export interface CheckoutHints {
  readonly runScripts: readonly ProcessHint[]
  /** Ids of the sessions that work in this checkout. */
  readonly sessionIds: ReadonlySet<string>
  /** Whether a process's folder is in this checkout, and not in a worktree nested inside it. */
  readonly holds: (cwd: string) => boolean
}

const PODIUM_PROGRAMS = new Set([
  'podium',
  'podium-cli',
  'podium-desktop',
  'podium-host',
  'podium-tunnel',
])
/**
 * Podium run from a checkout, this instance's or another's: the program is `bun`, and every
 * process of it is started with this condition (`cli-spawn.ts`, `sync-child.ts`, ...).
 */
const PODIUM_FROM_SOURCE = /(?:^|\s)--conditions[= ]@podium\/source(?=\s|$)/

const SESSION_HOSTS = new Set(['podium-host', 'abduco'])

const program = (name: string): string => name.replace(/\.exe$/i, '').toLowerCase()

export const isSessionHost = (name: string): boolean => SESSION_HOSTS.has(program(name))

/** One reading of the machine, indexed for the questions about a port. */
export class PortAttribution {
  private readonly rows: ReadonlyMap<number, ProcessRow>
  private readonly children = new Map<number, number[]>()
  private readonly podium: ReadonlySet<number>
  private readonly agents: ReadonlySet<number>
  private readonly trees = new Map<string, ReadonlySet<number>>()

  constructor(
    private readonly machine: MachinePorts,
    private readonly own: PodiumProcesses,
  ) {
    this.rows = new Map(machine.processes.map((row) => [row.pid, row]))
    for (const { pid, ppid } of machine.processes) {
      const siblings = this.children.get(ppid)
      if (siblings) siblings.push(pid)
      else this.children.set(ppid, [pid])
    }
    const agents = new Set<number>()
    const sessionRoots = new Set<number>()
    for (const session of own.sessions) {
      const roots = this.roots(session)
      this.trees.set(session.sessionId, this.tree(roots))
      for (const root of roots) {
        sessionRoots.add(root)
        if (!session.agent) continue
        if (isSessionHost(this.rows.get(root)?.name ?? ''))
          for (const child of this.children.get(root) ?? []) agents.add(child)
        else agents.add(root)
      }
    }
    this.agents = agents
    const started = new Set([
      ...sessionRoots,
      ...(own.apps ?? []).flatMap((hint) => this.roots(hint)),
    ])
    // Sessions and started apps can hang under the daemon; what they start is not Podium's.
    this.podium = this.tree(own.pids, started)
  }

  /** The ports of one checkout, most trusted first. */
  ports(checkout: CheckoutHints): PreviewPort[] {
    const runTree = this.tree(checkout.runScripts.flatMap((hint) => this.roots(hint)))
    const scopes = checkout.runScripts.flatMap(({ scopeUnit }) => scopeUnit ?? [])
    const source = (pid: number): PreviewPortSource | undefined => {
      const detail = this.machine.details.get(pid)
      if (runTree.has(pid) || inScope(detail, scopes)) return 'run-script'
      if (this.inSession(pid, detail, checkout.sessionIds)) return 'session'
      return detail?.cwd !== undefined && checkout.holds(detail.cwd) ? 'directory' : undefined
    }
    const found: PreviewPort[] = []
    for (const port of new Set(this.machine.listeners.map((listener) => listener.port))) {
      if (this.refusal(port)) continue
      const reached = (['127.0.0.1', '::1'] as const).flatMap((address) => {
        const owners = this.ownersAt(port, address)
        const sources = owners.map((pid) => (pid === undefined ? undefined : source(pid)))
        // Several processes can share one socket (a server and its workers). One stranger
        // among them could answer instead, so all must belong here; the weakest reason counts.
        if (sources.length === 0 || sources.includes(undefined)) return []
        const weakest = Math.max(
          ...sources.map((each) => PREVIEW_PORT_SOURCES.indexOf(each as PreviewPortSource)),
        )
        return [{ address, rank: weakest, pid: owners[0] as number }]
      })
      const first = reached[0]
      if (!first) continue
      found.push({
        port,
        source: PREVIEW_PORT_SOURCES[
          Math.max(...reached.map(({ rank }) => rank))
        ] as PreviewPortSource,
        addresses: reached.map(({ address }) => address),
        process: (this.rows.get(first.pid)?.name ?? '').slice(0, 256),
      })
    }
    return found.sort(
      (a, b) =>
        PREVIEW_PORT_SOURCES.indexOf(a.source) - PREVIEW_PORT_SOURCES.indexOf(b.source) ||
        a.port - b.port,
    )
  }

  /** Why nobody may open this port as a preview, typed or found. */
  refusal(port: number): RefusedPort | undefined {
    if (this.own.ports.has(port)) return 'podium'
    if (isDebuggerPort(port, '', undefined)) return 'debugger'
    for (const listener of this.machine.listeners) {
      if (listener.port !== port || listener.pid === undefined) continue
      const { pid } = listener
      const name = this.rows.get(pid)?.name ?? ''
      const detail = this.machine.details.get(pid)
      if (
        this.podium.has(pid) ||
        PODIUM_PROGRAMS.has(program(name)) ||
        PODIUM_FROM_SOURCE.test(detail?.command ?? '')
      )
        return 'podium'
      if (this.agents.has(pid) || this.own.agentPrograms.has(program(name))) return 'agent'
      if (isDebuggerPort(port, name, detail)) return 'debugger'
    }
    return undefined
  }

  /**
   * The processes a connection to `address` reaches: the exact listener wins over one on every
   * address, and an IPv6 one on every address takes IPv4 too when nothing else does.
   */
  private ownersAt(port: number, address: '127.0.0.1' | '::1'): (number | undefined)[] {
    const order = address === '::1' ? ['::1', '::'] : ['127.0.0.1', '0.0.0.0', '::']
    for (const bound of order) {
      const owners = this.machine.listeners.filter(
        (listener) => listener.port === port && listener.address === bound,
      )
      if (owners.length > 0) return [...new Set(owners.map(({ pid }) => pid))]
    }
    return []
  }

  private inSession(
    pid: number,
    detail: ProcessDetail | undefined,
    sessionIds: ReadonlySet<string>,
  ): boolean {
    if (detail?.sessionId !== undefined && sessionIds.has(detail.sessionId)) return true
    return this.own.sessions.some(
      ({ sessionId, scopeUnit }) =>
        sessionIds.has(sessionId) &&
        (this.trees.get(sessionId)?.has(pid) || (scopeUnit && inScope(detail, [scopeUnit]))),
    )
  }

  private roots(hint: ProcessHint): number[] {
    const hosts = this.machine.processes.filter(({ pid, name }) => {
      if (!isSessionHost(name)) return false
      const command = this.machine.details.get(pid)?.command ?? ''
      return hint.labels.some((label) => command.includes(label))
    })
    const roots = hosts.map(({ pid }) => pid)
    return hint.pid !== undefined && this.rows.has(hint.pid) ? [...roots, hint.pid] : roots
  }

  /** `roots` and everything below them, not entering `except`. */
  private tree(roots: readonly number[], except?: ReadonlySet<number>): Set<number> {
    const seen = new Set<number>()
    const open = [...roots]
    for (let pid = open.pop(); pid !== undefined; pid = open.pop()) {
      // 0 and 1 are the system's: every orphan on the machine hangs there.
      if (pid <= 1 || seen.has(pid) || except?.has(pid) || !this.rows.has(pid)) continue
      seen.add(pid)
      open.push(...(this.children.get(pid) ?? []))
    }
    return seen
  }
}

const inScope = (detail: ProcessDetail | undefined, units: readonly string[]): boolean => {
  const folders = detail?.cgroup?.split('/') ?? []
  return units.some((unit) => folders.includes(unit))
}
