/**
 * THE ONLY WAY FROM A PREVIEW TO A PORT ON THIS MACHINE (POD-25).
 *
 * Every new connection goes through {@link AppConnector.connect}: HTTP and WebSocket, a detected
 * port and a typed one. Each time, this machine's own reading of its ports decides (POD-26):
 *
 * 1. a port nobody may preview is refused: Podium's own, an agent's, a debugger's. The app is
 *    spoken to as `localhost`, so a tunnel to a Podium server would look like a request from this
 *    computer. A TYPED port is asked about with `refused`; a DETECTED one with `check`, whose one
 *    reading holds the same refusal;
 * 2. a DETECTED port is still held by its checkout, on the address about to be used, so a port
 *    another program took over stops being served. A TYPED port skips this step only;
 * 3. the connection is to 127.0.0.1 or ::1, read off the connected socket.
 *
 * A check that is not supplied, or that throws, refuses. A kept-alive connection needs no new
 * check, because it stays with the process that accepted it. A reading costs up to a quarter of a
 * second on macOS, which is why connections are kept.
 */
import { Agent, type AgentOptions } from 'node:http'
import { connect as netConnect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { PreviewAddress, PreviewPortChoice, PreviewResetCode } from '@podium/protocol'

const CONNECT_TIMEOUT_MS = 10_000
const LOOPBACK: ReadonlySet<string | undefined> = new Set(['127.0.0.1', '::1'])
/** An idle connection is dropped before most dev servers would (Node's own limit is 5 s). */
const IDLE_MS = 4_000

export type RefusedPreviewPort = 'podium' | 'agent' | 'debugger'

/** What this machine knows about its ports (POD-26, `preview-ports/finder.ts`). */
export interface PreviewPortPolicy {
  /** False where this system's ports cannot be read at all (Windows for now): nothing is served. */
  readonly supported?: boolean
  /** Why nobody may preview the port, whoever asks and however it was chosen. */
  readonly refused?: (port: number) => Promise<RefusedPreviewPort | undefined>
  /** `refused`, and then whether the checkout's own app holds the port, and on which addresses. */
  readonly check?: (
    checkout: string,
    port: number,
  ) => Promise<
    | { readonly state: 'found'; readonly port: { readonly addresses: readonly PreviewAddress[] } }
    | { readonly state: 'not-verified' }
    | { readonly state: 'refused'; readonly reason: RefusedPreviewPort }
  >
}

export class AppFailure extends Error {
  constructor(
    readonly code: PreviewResetCode,
    message: string,
  ) {
    super(message)
    this.name = 'AppFailure'
  }
}

const REFUSED: Readonly<Record<RefusedPreviewPort, string>> = {
  podium: "is one of Podium's own, so it cannot be previewed",
  agent: "belongs to a coding agent's own server, so it cannot be previewed",
  debugger: 'is a debugger, so it cannot be previewed',
}

export class AppConnector {
  /** Kept-alive connections of this preview. Each new one is made by {@link connect}. */
  readonly agent: Agent
  /** The one that answered last goes first; both stay, for an app that restarts on the other. */
  private addresses: readonly PreviewAddress[]

  constructor(
    readonly port: number,
    private readonly chosen: PreviewPortChoice,
    private readonly policy: PreviewPortPolicy,
    address?: PreviewAddress,
  ) {
    this.addresses = address ? [address] : ['127.0.0.1', '::1']
    this.agent = new CheckedAgent(() => this.connect(), { keepAlive: true, timeout: IDLE_MS })
  }

  async connect(): Promise<Socket> {
    for (const address of await this.allowedAddresses()) {
      const socket = await dial(this.port, address)
      if (socket === undefined) continue
      if (!LOOPBACK.has(socket.remoteAddress)) {
        socket.destroy()
        throw new AppFailure('port-refused', 'The connection left this machine.')
      }
      if (this.addresses[0] !== address)
        this.addresses = [address, ...this.addresses.filter((each) => each !== address)]
      return socket
    }
    throw new AppFailure('app-unreachable', `Nothing answers on port ${this.port}.`)
  }

  /** The checks alone, before the preview socket is dialled. */
  async allowed(): Promise<void> {
    await this.allowedAddresses()
  }

  close(): void {
    this.agent.destroy()
  }

  /** The addresses the port may be dialled on now. Throws when there are none. */
  private async allowedAddresses(): Promise<readonly PreviewAddress[]> {
    const { chosen, port, policy } = this
    if (policy.supported === false)
      throw new AppFailure('port-refused', 'Live previews need a machine with macOS or Linux.')
    if (chosen.how === 'typed') {
      if (policy.refused === undefined) throw this.unread()
      const reason = await policy.refused(port).catch(() => {
        throw this.unread()
      })
      if (reason !== undefined) throw this.forbidden(reason)
      return this.addresses
    }
    if (policy.check === undefined) throw this.unread()
    const answer = await policy.check(chosen.checkout, port).catch(() => {
      throw this.unread()
    })
    if (answer.state === 'refused') throw this.forbidden(answer.reason)
    const held =
      answer.state === 'found'
        ? this.addresses.filter((address) => answer.port.addresses.includes(address))
        : []
    if (held.length === 0)
      throw new AppFailure('port-refused', `Port ${port} is no longer this task's app.`)
    return held
  }

  private unread(): AppFailure {
    return new AppFailure(
      'port-refused',
      `This machine could not check who uses port ${this.port}.`,
    )
  }

  private forbidden(reason: RefusedPreviewPort): AppFailure {
    return new AppFailure('port-refused', `Port ${this.port} ${REFUSED[reason]}.`)
  }
}

/** The connected socket, or undefined when nobody listens there. */
function dial(port: number, address: PreviewAddress): Promise<Socket | undefined> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: address, port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new AppFailure('app-unreachable', `Port ${port} does not answer.`))
    }, CONNECT_TIMEOUT_MS)
    const failed = (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      if (
        ['ECONNREFUSED', 'EADDRNOTAVAIL', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code ?? '')
      )
        resolve(undefined)
      else reject(error)
    }
    socket.once('error', failed)
    socket.once('connect', () => {
      clearTimeout(timer)
      socket.off('error', failed)
      resolve(socket)
    })
  })
}

class CheckedAgent extends Agent {
  constructor(
    private readonly make: () => Promise<Socket>,
    options: AgentOptions,
  ) {
    super(options)
  }

  override createConnection(
    _options: unknown,
    made?: (error: Error | null, socket: Duplex) => void,
  ): undefined {
    this.make().then(
      (socket) => made?.(null, socket),
      (error: Error) => made?.(error, undefined as unknown as Duplex),
    )
    return undefined
  }
}
