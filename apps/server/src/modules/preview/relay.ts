/**
 * LIVE PREVIEW TRAFFIC ON THE SERVER (POD-25): the pages and the hot reload of an app running on
 * a machine, reached through a socket that machine dials.
 *
 * {@link PreviewRelay.open} makes a one-use ticket and has the machine told of it over its link
 * (`preview.connect`); the machine dials `/preview-stream` with it, and the {@link PreviewTunnel}
 * is that socket. It lives in the machine process, one relay per live composition, so whoever
 * serves the browser runs there too.
 *
 * WHAT THIS DOES NOT DECIDE. Who may open a preview, for how long and at which address is the
 * caller's ({@link PreviewAccess}). So are the headers of the answer: `Location`, `Set-Cookie`,
 * framing and policy headers arrive as the app sent them.
 *
 * WHAT IT DOES TO A REQUEST'S HEADERS. The machine sets `Host` to `localhost:<port>`, because dev
 * servers refuse another one. `Origin` and `Referer` are rewritten to match only when they are the
 * preview's own: another site's stay as they are, so the app's own check still refuses them.
 * Podium's cookies and `podium-*` / `x-podium-*` headers never leave this process, and neither
 * does what proxies on the way added (`X-Forwarded-*`), which names an address the app is not at.
 *
 * In memory only: open tunnels and the tickets of those not yet dialled, which are facts about
 * sockets of this process.
 */
import { randomBytes } from 'node:crypto'
import type { MachineId } from '@podium/model'
import {
  PREVIEW_MAX_REQUESTS,
  PREVIEW_MAX_SOCKETS,
  PREVIEW_MAX_WAITING,
  type PreviewAddress,
  type PreviewClose,
  type PreviewConnectAnswer,
  type PreviewConnectRequest,
  type PreviewHead,
  type PreviewHeaders,
  type PreviewOpen,
  type PreviewPortChoice,
  type PreviewResetCode,
  previewClose,
  previewEndToEndHeaders,
} from '@podium/protocol'
import {
  PreviewMux,
  type PreviewNotOpened,
  type PreviewStream,
  type PreviewStreamEnd,
  type PreviewStreamHandler,
} from '@podium/runtime/preview-mux'
import type { GatewaySocket } from '../../gateway/ws-send'
import { isMachineQueryRefused } from '../machine-queries/refusal'
import type { ControlOutcome } from '../machine-queries/service'

const MAX_TUNNELS = 128
/** From the ticket to the machine's socket. */
const DIAL_DEADLINE_MS = 20_000

export interface PreviewTarget {
  readonly machineId: MachineId
  readonly port: number
  /** The loopback address the app listens on, when known. Absent: IPv4, then IPv6. */
  readonly address?: PreviewAddress
  /** `detected`: the machine checks before each connection that the checkout still holds it. */
  readonly chosen: PreviewPortChoice
  /** The address the browser shows the preview at: `https://abc.example`, no path. */
  readonly origin: string
}

/**
 * THE CALLER'S GRANT. A preview must end at once when its person signs out or loses access, and
 * `maintain` alone is not at once: it is the net under the two that are.
 */
export interface PreviewAccess {
  /**
   * Whether the preview may go on. Asked when it is opened, when the machine dials, and then on
   * the socket plane's client heartbeat, every 15 seconds. False or a throw ends the tunnel as
   * `close` does; so does no answer within two heartbeats.
   */
  maintain(): Promise<boolean>
  /** The device sign-in it was opened with: its end (sign-out) ends the tunnel at once. */
  readonly credentialId?: string
}

/** Why a preview could not be opened. `message` is a sentence for a person. */
export class PreviewRefusal extends Error {
  constructor(
    readonly reason:
      | 'forbidden'
      | 'machine-offline'
      | 'machine-too-old'
      /** The machine said no: `message` is its reason. */
      | 'refused'
      | 'no-answer'
      | 'too-many',
    message: string,
  ) {
    super(message)
    this.name = 'PreviewRefusal'
  }
}

/** Why one request or WebSocket of an open preview ended early. */
export class PreviewStreamError extends Error {
  constructor(
    /** `bad-request`: a method, path, header count or subprotocol list no preview can carry. */
    readonly code: PreviewResetCode | PreviewNotOpened | 'busy',
    message: string,
  ) {
    super(message)
    this.name = 'PreviewStreamError'
  }
}

export interface PreviewRequest {
  readonly method: string
  /** Path and query, as the browser sent them. */
  readonly path: string
  readonly headers: PreviewHeaders
  readonly body?: ReadableStream<Uint8Array> | null
  readonly signal?: AbortSignal
}

export interface PreviewResponse {
  readonly status: number
  readonly statusText: string
  readonly headers: PreviewHeaders
  /** Null when the answer has none by its method or status. Read it or cancel it. */
  readonly body: ReadableStream<Uint8Array> | null
}

export interface PreviewSocketRequest {
  readonly path: string
  readonly headers: PreviewHeaders
  readonly protocols: readonly string[]
  /**
   * A message of the app. Return a promise when the browser is slow: the app is held back until
   * it settles. A throw or a rejection ends the WebSocket, and `onClose` is called.
   */
  readonly onMessage: (message: string | Uint8Array) => void | Promise<void>
  /** The app or the tunnel ended it. Not called after `close` here. */
  readonly onClose: (close: PreviewClose) => void
  readonly signal?: AbortSignal
}

export interface PreviewSocket {
  /** The subprotocol the app chose, or ''. */
  readonly protocol: string
  /** Settles once the message left for the machine: wait for it before reading more. */
  send(message: string | Uint8Array): Promise<void>
  close(code?: number, reason?: string): void
}

/** What the socket plane needs of an admitted `/preview-stream` dial. */
export interface PreviewAttach {
  open(socket: GatewaySocket): void
  maintain(): Promise<boolean>
  readonly credentialId?: string
}

/** Podium's cookies, by name: a sign-in's and every other of the family, whatever the prefix. */
export const PODIUM_COOKIE = /^(?:__(?:[a-z]+-)+)?podium(?:[._=-]|$)/i
/** Podium's own headers, and what proxies in front of the server added. */
const NOT_THE_APPS = /^(?:x-)?podium-|^x-forwarded-|^(?:forwarded|x-real-ip)$/i

/** A browser's headers as the app may see them; the module comment says what changes. */
export function previewRequestHeaders(
  headers: PreviewHeaders,
  target: Pick<PreviewTarget, 'origin' | 'port'>,
): PreviewHeaders {
  const local = `http://localhost:${target.port}`
  const own = target.origin
  return previewEndToEndHeaders(headers).flatMap(([name, value]): PreviewHeaders => {
    const lower = name.toLowerCase()
    if (NOT_THE_APPS.test(lower)) return []
    if (lower === 'cookie') {
      const kept = value
        .split(';')
        .map((cookie) => cookie.trim())
        .filter((cookie) => cookie !== '' && !PODIUM_COOKIE.test(cookie))
      return kept.length === 0 ? [] : [[name, kept.join('; ')]]
    }
    if (lower === 'origin' && value === own) return [[name, local]]
    if (lower === 'referer' && (value === own || value.startsWith(`${own}/`)))
      return [[name, local + value.slice(own.length)]]
    return [[name, value]]
  })
}

const errorOf = (why: PreviewStreamEnd): PreviewStreamError =>
  why.kind === 'reset'
    ? new PreviewStreamError(why.reset.code, why.reset.message)
    : why.kind === 'tunnel'
      ? new PreviewStreamError('tunnel-closed', 'The connection to the machine ended.')
      : new PreviewStreamError('app-refused', 'The app closed the connection.')

const NOT_OPENED: Readonly<Record<PreviewNotOpened, string>> = {
  'tunnel-closed': 'The connection to the machine ended.',
  'too-large': 'The request has too many headers.',
  'bad-request': 'A preview cannot carry this request.',
}

const cancelled = () => new PreviewStreamError('cancelled', 'The request was cancelled.')

/** One open preview: a socket to the machine, for one port. */
export class PreviewTunnel {
  /** Settles with why the tunnel ended. Open another one to go on. */
  readonly closed: Promise<string>
  private settleClosed: (reason: string) => void = () => {}
  private readonly mux: PreviewMux
  private readonly line: (() => void)[] = []
  private requests = 0
  private sockets = 0
  private over = false

  /** @internal Made by {@link PreviewRelay}. */
  constructor(
    private readonly socket: GatewaySocket,
    private readonly target: PreviewTarget,
  ) {
    this.closed = new Promise((settle) => {
      this.settleClosed = settle
    })
    this.mux = new PreviewMux({
      socket: {
        send: (frame) => {
          if (socket.readyState !== 1) return false
          const sent = socket.sendBinary?.(frame, false)
          return sent !== undefined && sent !== 0
        },
        bufferedAmount: () => socket.bufferedAmount,
        onceDrained: (resume) => {
          const off = socket.onDrain?.(() => {
            off?.()
            resume()
          })
        },
      },
      onBroken: (reason) => this.end(reason),
    })
    socket.on('message', (message) => {
      if (typeof message === 'string') this.end('the machine sent a text frame')
      else this.mux.receive(message)
    })
    socket.on('close', () => this.end('the connection to the machine ended'))
  }

  get open(): boolean {
    return !this.over
  }

  /**
   * End the preview now: every running answer breaks off, every WebSocket closes, what waits in
   * line is refused, and the socket to the machine is dropped, all before this returns. Call it
   * the moment the grant ends (lost access, a removed worktree).
   */
  close(): void {
    this.end('closed')
  }

  private end(reason: string): void {
    if (this.over) return
    this.over = true
    this.mux.end(reason)
    for (const next of this.line.splice(0)) next()
    this.socket.terminate()
    this.settleClosed(reason)
  }

  private toApp(headers: PreviewHeaders): PreviewHeaders {
    return previewRequestHeaders(headers, this.target)
  }

  private openStream(open: PreviewOpen, handler: PreviewStreamHandler): PreviewStream {
    const stream = this.mux.openStream(open, handler)
    if (typeof stream !== 'string') return stream
    throw new PreviewStreamError(stream, NOT_OPENED[stream])
  }

  /** A turn among the requests that run at once. Rejects when the line is full. */
  private async turn(signal: AbortSignal | undefined): Promise<() => void> {
    if (this.requests >= PREVIEW_MAX_REQUESTS) {
      if (this.line.length >= PREVIEW_MAX_WAITING)
        throw new PreviewStreamError('busy', 'The preview has too many requests waiting.')
      await new Promise<void>((resolve, reject) => {
        const next = () => {
          signal?.removeEventListener('abort', leave)
          resolve()
        }
        const leave = () => {
          const at = this.line.indexOf(next)
          if (at !== -1) this.line.splice(at, 1)
          reject(cancelled())
        }
        this.line.push(next)
        signal?.addEventListener('abort', leave, { once: true })
      })
    } else this.requests += 1
    let left = false
    return () => {
      if (left) return
      left = true
      // The place goes to the next in line, or is free.
      const next = this.line.shift()
      if (next) next()
      else this.requests -= 1
    }
  }

  /**
   * One HTTP request to the app. Resolves with the head of its answer; bodies are streamed both
   * ways, and the app is read only as fast as the answer's body is. Rejects with a
   * {@link PreviewStreamError}. An answer that breaks off later errors its body with one.
   */
  async fetch(request: PreviewRequest): Promise<PreviewResponse> {
    const { signal } = request
    if (signal?.aborted) throw cancelled()
    const leave = await this.turn(signal)
    let stream: PreviewStream | undefined
    let upload: ReadableStreamDefaultReader<Uint8Array> | undefined
    let done = false
    let aborted = () => {}
    const abort = () => {
      stream?.reset('cancelled')
      finish()
    }
    const finish = () => {
      if (done) return
      done = true
      leave()
      signal?.removeEventListener('abort', aborted)
      void upload?.cancel().catch(() => {})
    }
    try {
      if (signal?.aborted) throw cancelled()
      const pieces: Uint8Array[] = []
      let ended = false
      let failure: PreviewStreamError | undefined
      let reader: ReadableStreamDefaultController<Uint8Array> | undefined
      let wanted: (() => void) | undefined
      const give = () => {
        if (!reader || !wanted) return
        const piece = pieces.shift()
        if (piece) {
          const settle = wanted
          wanted = undefined
          reader.enqueue(piece)
          stream?.consumed(piece.byteLength)
          settle()
        } else if (failure) {
          reader.error(failure)
          wanted()
          wanted = undefined
        } else if (ended) {
          reader.close()
          wanted()
          wanted = undefined
        }
      }
      const head = await new Promise<Extract<PreviewHead, { kind: 'http' }>>((resolve, reject) => {
        aborted = () => {
          abort()
          failure = cancelled()
          reject(failure)
          give()
        }
        signal?.addEventListener('abort', aborted, { once: true })
        stream = this.openStream(
          {
            kind: 'http',
            method: request.method,
            path: request.path,
            headers: this.toApp(request.headers),
            body: Boolean(request.body),
          },
          {
            head: (answer) => {
              if (answer.kind === 'http') resolve(answer)
            },
            data: (piece) => {
              pieces.push(piece)
              give()
            },
            end: () => {
              ended = true
              // An app may answer before it read the whole request: the rest is not wanted.
              if (upload) stream?.reset('cancelled')
              finish()
              give()
            },
            ended: (why) => {
              failure = errorOf(why)
              reject(failure)
              finish()
              give()
            },
          },
        )
        if (request.body) {
          const source = request.body.getReader()
          upload = source
          void this.upload(stream, source).then(() => {
            upload = undefined
          })
        }
      })
      const bodiless = request.method === 'HEAD' || [204, 205, 304].includes(head.status)
      return {
        status: head.status,
        statusText: head.statusText,
        headers: head.headers,
        body: bodiless
          ? null
          : new ReadableStream<Uint8Array>(
              {
                start: (controller) => {
                  reader = controller
                },
                pull: () =>
                  new Promise<void>((settle) => {
                    wanted = settle
                    give()
                  }),
                cancel: () => {
                  pieces.length = 0
                  abort()
                },
              },
              { highWaterMark: 0 },
            ),
      }
    } catch (error) {
      finish()
      throw error
    }
  }

  private async upload(
    stream: PreviewStream,
    source: ReadableStreamDefaultReader<Uint8Array>,
  ): Promise<void> {
    try {
      for (;;) {
        const { done, value } = await source.read()
        if (done) break
        if (!(await stream.write(value))) return
      }
      stream.end()
    } catch {
      // The browser broke its upload off.
      stream.reset('cancelled')
    }
  }

  /** One WebSocket to the app, open when this resolves. */
  async connect(request: PreviewSocketRequest): Promise<PreviewSocket> {
    const { signal } = request
    if (signal?.aborted) throw cancelled()
    if (this.sockets >= PREVIEW_MAX_SOCKETS)
      throw new PreviewStreamError('busy', 'The preview has too many WebSockets open.')
    this.sockets += 1
    let counted = true
    const leave = () => {
      if (counted) this.sockets -= 1
      counted = false
    }
    let opened = false
    let stream: PreviewStream | undefined
    try {
      const head = await new Promise<Extract<PreviewHead, { kind: 'websocket' }>>(
        (resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              if (opened) return
              stream?.reset('cancelled')
              reject(cancelled())
            },
            { once: true },
          )
          stream = this.openStream(
            {
              kind: 'websocket',
              path: request.path,
              headers: this.toApp(request.headers),
              protocols: [...request.protocols],
            },
            {
              head: (answer) => {
                if (answer.kind !== 'websocket') return
                opened = true
                resolve(answer)
              },
              message: (message) => request.onMessage(message),
              ended: (why) => {
                const told = !counted
                leave()
                if (!opened) return reject(errorOf(why))
                // Closed here already, while its last messages were still leaving.
                if (told) return
                // 1006 cannot be sent: to the browser a broken app is "going away".
                request.onClose(
                  why.kind === 'close'
                    ? why.close
                    : { code: 1001, reason: 'the preview connection ended' },
                )
              },
            },
          )
        },
      )
      const live = stream as unknown as PreviewStream
      return {
        protocol: head.protocol,
        send: async (message) => {
          await live.sendMessage(message)
        },
        close: (code, reason = '') => {
          leave()
          live.close(previewClose(code, reason))
        },
      }
    } catch (error) {
      leave()
      throw error
    }
  }
}

interface Pending {
  readonly target: PreviewTarget
  readonly access: PreviewAccess
  /** Hands the tunnel to whoever opened it, or closes it when they were refused meanwhile. */
  readonly attached: (tunnel: PreviewTunnel) => void
}

export interface PreviewRelayDeps {
  /** `preview.connect` on the machine, sent at most once. */
  readonly connect: (
    machineId: MachineId,
    request: PreviewConnectRequest,
  ) => Promise<ControlOutcome<PreviewConnectAnswer>>
}

export class PreviewRelay {
  private readonly pending = new Map<string, Pending>()
  private readonly tunnels = new Set<PreviewTunnel>()

  constructor(private readonly deps: PreviewRelayDeps) {}

  /**
   * Open a preview of one port of one machine. Resolves once the machine's socket is here;
   * whether the app itself answers shows in the first request. Throws a {@link PreviewRefusal}.
   */
  async open(target: PreviewTarget, access: PreviewAccess): Promise<PreviewTunnel> {
    if (!(await access.maintain().catch(() => false)))
      throw new PreviewRefusal('forbidden', 'You may not open this preview.')
    if (this.tunnels.size + this.pending.size >= MAX_TUNNELS)
      throw new PreviewRefusal('too-many', 'Too many previews are open.')
    const ticket = randomBytes(32).toString('base64url')
    let deadline: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<PreviewTunnel>((resolve, reject) => {
        let refused = false
        const refuse = (why: PreviewRefusal) => {
          refused = true
          reject(why)
        }
        const attached = (tunnel: PreviewTunnel) => {
          if (refused) tunnel.close()
          else resolve(tunnel)
        }
        this.pending.set(ticket, { target, access, attached })
        deadline = setTimeout(
          () =>
            refuse(
              new PreviewRefusal('no-answer', 'The machine did not open the preview in time.'),
            ),
          DIAL_DEADLINE_MS,
        )
        this.deps
          .connect(target.machineId, {
            ticket,
            port: target.port,
            ...(target.address ? { address: target.address } : {}),
            chosen: target.chosen,
          })
          .then(
            (outcome) => {
              // `unknown`: the machine may be dialling; the deadline decides.
              if (outcome.status === 'answered' && !outcome.answer.ok)
                refuse(new PreviewRefusal('refused', outcome.answer.error))
            },
            (error: unknown) => refuse(refusalOf(error)),
          )
      })
    } finally {
      clearTimeout(deadline)
      this.pending.delete(ticket)
    }
  }

  /** The machine's dial of `/preview-stream`, before its upgrade. */
  async upgrade(request: Request): Promise<PreviewAttach | Response> {
    const ticket = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    const pending = this.pending.get(ticket)
    // One use, also when the upgrade then fails.
    this.pending.delete(ticket)
    if (!pending || !(await pending.access.maintain().catch(() => false)))
      return new Response('Unauthorized', { status: 401 })
    let tunnel: PreviewTunnel | undefined
    const { credentialId } = pending.access
    return {
      ...(credentialId ? { credentialId } : {}),
      open: (socket) => {
        const opened = new PreviewTunnel(socket, pending.target)
        tunnel = opened
        this.tunnels.add(opened)
        void opened.closed.then(() => this.tunnels.delete(opened))
        pending.attached(opened)
      },
      maintain: async () => {
        if (tunnel !== undefined && !tunnel.open) return false
        const goesOn = await pending.access.maintain().catch(() => false)
        if (!goesOn) tunnel?.close()
        return goesOn
      },
    }
  }

  dispose(): void {
    for (const tunnel of [...this.tunnels]) tunnel.close()
  }
}

function refusalOf(error: unknown): PreviewRefusal {
  if (!isMachineQueryRefused(error))
    return new PreviewRefusal('no-answer', 'The machine could not be asked to open the preview.')
  if (error.reason === 'machine-offline' || error.reason === 'link-lost')
    return new PreviewRefusal('machine-offline', "The task's machine is offline.")
  if (error.reason === 'machine-too-old' || error.reason === 'unknown-kind')
    return new PreviewRefusal('machine-too-old', 'Update Podium on this machine to preview apps.')
  return new PreviewRefusal(
    'refused',
    error.message || `The machine refused the preview (${error.reason}).`,
  )
}
