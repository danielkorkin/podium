/**
 * MANY STREAMS ON ONE PREVIEW SOCKET (POD-25), the same code on both ends: the server opens the
 * streams (`openStream`), the daemon answers them (`onOpen`). The frames are
 * `@podium/protocol`'s `messages/preview.ts`.
 *
 * SENDING. Nothing is written to the socket past {@link SOCKET_HIGH_WATER_BYTES} waiting in it.
 * Under that mark the streams take turns, one piece each, so a large download holds up neither
 * another request nor its own window's worth. WebSocket streams go before HTTP bodies: a hot
 * reload message never waits behind a page's assets. `write` resolves when its bytes have left
 * for the socket, which is what the producer waits for before it reads more.
 *
 * RECEIVING. A piece counts against the stream's window until its handler says `consumed`. A peer
 * that sends past the window, or a frame that is none, ends the whole tunnel: it is a broken peer,
 * and the window is what bounds this process's memory. So what a page or an app decides (a method,
 * a status, how many headers) is checked before it is sent, and costs only its own stream.
 */
import {
  decodePreviewFrame,
  encodePreviewFrame,
  encodePreviewJson,
  encodePreviewWindow,
  PREVIEW_FRAME,
  PREVIEW_MAX_HEAD_BYTES,
  PREVIEW_MAX_MESSAGE_BYTES,
  PREVIEW_PIECE_BYTES,
  PREVIEW_WINDOW_BYTES,
  PreviewClose,
  PreviewHead,
  PreviewOpen,
  PreviewReset,
  type PreviewResetCode,
  previewJson,
  previewWindowBytes,
} from '@podium/protocol'

/** Bytes waiting in the socket over which no more data is written to it. */
export const SOCKET_HIGH_WATER_BYTES = 256 * 1024
/** Consumed bytes are returned in steps of this many, not piece by piece. */
const WINDOW_STEP_BYTES = PREVIEW_WINDOW_BYTES / 4

export interface PreviewMuxSocket {
  /** False when the socket did not take the frame: the tunnel ends. */
  send(frame: Uint8Array<ArrayBuffer>): boolean
  bufferedAmount(): number
  /** Call back once, when `bufferedAmount` has gone down. */
  onceDrained(resume: () => void): void
}

/** Why {@link PreviewMux.openStream} opened nothing. */
export type PreviewNotOpened = 'tunnel-closed' | 'too-large' | 'bad-request'

/** What one side of a stream hears. No call comes after `ended`, or after this side's `reset`. */
export interface PreviewStreamHandler {
  head?(head: PreviewHead): void
  /** A piece of an HTTP body. Say `consumed` with its length once it was taken. */
  data?(piece: Uint8Array): void
  /** The peer's HTTP body is complete. */
  end?(): void
  /**
   * A whole WebSocket message. The promise settles once it was taken. A throw or a rejection ends
   * the stream, and `ended` is called.
   */
  message?(message: string | Uint8Array): void | Promise<void>
  /** The stream is over: the peer's close or reset, or the tunnel's end. */
  ended(why: PreviewStreamEnd): void
}

export type PreviewStreamEnd =
  | { readonly kind: 'close'; readonly close: PreviewClose }
  | { readonly kind: 'reset'; readonly reset: PreviewReset }
  | { readonly kind: 'tunnel'; readonly reason: string }

type Outgoing =
  | {
      readonly kind: 'data' | 'text' | 'binary'
      readonly bytes: Uint8Array
      offset: number
      readonly settle: (sent: boolean) => void
    }
  | { readonly kind: 'end' }
  | { readonly kind: 'close'; readonly close: PreviewClose }

export class PreviewStream {
  private readonly queue: Outgoing[] = []
  private credit = PREVIEW_WINDOW_BYTES
  /** Bytes received and not yet returned to the peer. */
  private held = 0
  private owed = 0
  private parts: Uint8Array[] = []
  private partBytes = 0
  private partKind: 'text' | 'binary' | undefined
  private delivering = 0
  private delivery: Promise<void> = Promise.resolve()
  private headed = false
  private over = false

  constructor(
    readonly id: number,
    readonly kind: PreviewOpen['kind'],
    private readonly mux: PreviewMux,
    private readonly handler: PreviewStreamHandler,
    /** This side has no HTTP body to send, or sent all of it. */
    private ended = false,
    /** The peer has no HTTP body to send, or sent all of it. */
    private peerEnded = false,
  ) {}

  get closed(): boolean {
    return this.over
  }

  /** False: the stream ended first, or the app's answer cannot be carried and ended it. */
  sendHead(head: PreviewHead): boolean {
    if (this.over) return false
    if (!PreviewHead.safeParse(head).success) {
      this.reset('app-failed', "The app's answer has a status or headers a preview cannot carry.")
      return false
    }
    const frame = encodePreviewJson(PREVIEW_FRAME.head, this.id, head)
    if (frame.byteLength > PREVIEW_MAX_HEAD_BYTES) {
      this.reset('too-large', "The app's answer has too many headers.")
      return false
    }
    this.mux.transmit(frame)
    return !this.over
  }

  /** A piece of an HTTP body. False: the stream ended first. */
  write(bytes: Uint8Array): Promise<boolean> {
    if (bytes.byteLength === 0) return Promise.resolve(!this.over)
    return this.enqueue('data', bytes)
  }

  /** A whole WebSocket message. False: the stream ended first. */
  sendMessage(message: string | Uint8Array): Promise<boolean> {
    return typeof message === 'string'
      ? this.enqueue('text', new TextEncoder().encode(message))
      : this.enqueue('binary', message)
  }

  /** This side's HTTP body is complete, after everything written so far. */
  end(): void {
    if (this.over) return
    this.queue.push({ kind: 'end' })
    this.mux.ready(this)
  }

  /** Close the WebSocket after everything sent so far. */
  close(close: PreviewClose): void {
    if (this.over) return
    this.queue.push({ kind: 'close', close })
    this.mux.ready(this)
  }

  /** End the stream now, in both directions; what waits is dropped. */
  reset(code: PreviewResetCode, message = ''): void {
    if (this.over) return
    this.mux.transmit(
      encodePreviewJson(PREVIEW_FRAME.reset, this.id, { code, message: message.slice(0, 2_000) }),
    )
    this.finish()
  }

  /** {@link reset}, for a reason the handler does not know yet. */
  private fail(code: PreviewResetCode, message: string): void {
    if (this.over) return
    this.reset(code, message)
    this.handler.ended({ kind: 'reset', reset: { code, message } })
  }

  /** `bytes` of a body were taken by its reader: the peer may send as many more. */
  consumed(bytes: number): void {
    if (this.over || bytes === 0) return
    this.held -= bytes
    this.owed += bytes
    if (this.owed < WINDOW_STEP_BYTES) return
    const owed = this.owed
    this.owed = 0
    this.mux.transmit(encodePreviewWindow(this.id, owed))
  }

  private enqueue(kind: 'data' | 'text' | 'binary', bytes: Uint8Array): Promise<boolean> {
    if (this.over) return Promise.resolve(false)
    return new Promise((settle) => {
      this.queue.push({ kind, bytes, offset: 0, settle })
      this.mux.ready(this)
    })
  }

  /** Whether the next turn would send something. */
  get sendable(): boolean {
    const next = this.queue[0]
    if (this.over || next === undefined) return false
    return next.kind === 'end' || next.kind === 'close' || next.bytes.byteLength === 0
      ? true
      : this.credit > 0
  }

  /** One piece, on this stream's turn. */
  sendNext(): void {
    const next = this.queue[0]
    if (next === undefined) return
    if (next.kind === 'end') {
      this.queue.shift()
      this.ended = true
      this.mux.transmit(encodePreviewFrame(PREVIEW_FRAME.end, this.id))
      if (this.peerEnded) this.finish()
      return
    }
    if (next.kind === 'close') {
      this.mux.transmit(encodePreviewJson(PREVIEW_FRAME.close, this.id, next.close))
      this.finish()
      return
    }
    const left = next.bytes.byteLength - next.offset
    const size = Math.min(left, this.credit, PREVIEW_PIECE_BYTES)
    const last = size === left
    const type =
      next.kind === 'data'
        ? PREVIEW_FRAME.data
        : next.kind === 'text'
          ? last
            ? PREVIEW_FRAME.textLast
            : PREVIEW_FRAME.text
          : last
            ? PREVIEW_FRAME.binaryLast
            : PREVIEW_FRAME.binary
    this.credit -= size
    const piece = next.bytes.subarray(next.offset, next.offset + size)
    next.offset += size
    if (last) this.queue.shift()
    this.mux.transmit(encodePreviewFrame(type, this.id, piece))
    if (last) next.settle(true)
  }

  /** A frame of the peer. False: it breaks the protocol. */
  receive(type: number, payload: Uint8Array): boolean {
    switch (type) {
      case PREVIEW_FRAME.head: {
        const head = previewJson(PreviewHead, payload)
        if (head === undefined || head.kind !== this.kind || this.headed) return false
        this.headed = true
        this.handler.head?.(head)
        return true
      }
      case PREVIEW_FRAME.data:
        if (this.kind !== 'http' || this.peerEnded || !this.take(payload.byteLength)) return false
        this.handler.data?.(payload)
        return true
      case PREVIEW_FRAME.end:
        if (this.kind !== 'http' || this.peerEnded) return false
        this.peerEnded = true
        this.handler.end?.()
        if (this.ended) this.finish()
        return true
      case PREVIEW_FRAME.text:
      case PREVIEW_FRAME.textLast:
        return this.takePart('text', payload, type === PREVIEW_FRAME.textLast)
      case PREVIEW_FRAME.binary:
      case PREVIEW_FRAME.binaryLast:
        return this.takePart('binary', payload, type === PREVIEW_FRAME.binaryLast)
      case PREVIEW_FRAME.window: {
        const bytes = previewWindowBytes(payload)
        if (bytes === undefined || this.credit + bytes > PREVIEW_WINDOW_BYTES) return false
        this.credit += bytes
        this.mux.ready(this)
        return true
      }
      case PREVIEW_FRAME.close: {
        const close = previewJson(PreviewClose, payload)
        if (close === undefined || this.kind !== 'websocket') return false
        // The messages before it are delivered first.
        void this.delivery.then(() => this.finish({ kind: 'close', close }))
        return true
      }
      case PREVIEW_FRAME.reset: {
        const reset = previewJson(PreviewReset, payload)
        if (reset === undefined) return false
        this.finish({ kind: 'reset', reset })
        return true
      }
      default:
        return false
    }
  }

  private take(bytes: number): boolean {
    // `owed` was consumed here, and the peer does not know it yet.
    if (this.held + this.owed + bytes > PREVIEW_WINDOW_BYTES) return false
    this.held += bytes
    return true
  }

  private takePart(kind: 'text' | 'binary', payload: Uint8Array, last: boolean): boolean {
    if (this.kind !== 'websocket' || !this.take(payload.byteLength)) return false
    if (this.partKind !== undefined && this.partKind !== kind) return false
    this.partKind = kind
    this.partBytes += payload.byteLength
    if (this.partBytes > PREVIEW_MAX_MESSAGE_BYTES) {
      this.fail('too-large', 'A WebSocket message is over the 32 MiB limit.')
      return true
    }
    this.parts.push(payload)
    if (!last) {
      // A message larger than the window can only arrive if its pieces are returned before it is
      // whole. Not while an earlier message waits for its reader: then the window holds.
      if (this.delivering === 0) this.returnParts()
      return true
    }
    const bytes = join(this.parts, this.partBytes)
    this.parts = []
    this.partBytes = 0
    this.partKind = undefined
    const message = kind === 'text' ? new TextDecoder().decode(bytes) : bytes
    this.delivering += 1
    this.delivery = this.delivery.then(async () => {
      try {
        if (!this.over) await this.handler.message?.(message)
      } catch {
        this.fail('cancelled', 'The reader of the messages failed.')
      }
      this.delivering -= 1
      if (this.delivering === 0) this.returnParts()
    })
    return true
  }

  /** Return everything held: no message waits for its reader. */
  private returnParts(): void {
    this.consumed(this.held)
  }

  /** The stream is over. `why` is told to the handler when this side did not end it. */
  finish(why?: PreviewStreamEnd): void {
    if (this.over) return
    this.over = true
    this.parts = []
    this.mux.forget(this)
    for (const item of this.queue.splice(0)) if ('settle' in item) item.settle(false)
    if (why) this.handler.ended(why)
  }
}

function join(parts: readonly Uint8Array[], bytes: number): Uint8Array {
  if (parts.length === 1) return parts[0] as Uint8Array
  const whole = new Uint8Array(bytes)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.byteLength
  }
  return whole
}

export interface PreviewMuxOptions {
  readonly socket: PreviewMuxSocket
  /** The daemon's side: a stream the server opened. Absent on the server. */
  readonly onOpen?: (open: PreviewOpen, attach: (h: PreviewStreamHandler) => PreviewStream) => void
  /** The peer broke the protocol, or the socket took no more: close the socket. */
  readonly onBroken: (reason: string) => void
}

export class PreviewMux {
  private readonly streams = new Map<number, PreviewStream>()
  /** Streams with something to send, in turn order; WebSockets apart, as they go first. */
  private readonly sockets = new Set<PreviewStream>()
  private readonly bodies = new Set<PreviewStream>()
  private nextId = 1
  private lastOpened = 0
  private waiting = false
  private pumping = false
  private over = false

  constructor(private readonly options: PreviewMuxOptions) {}

  get size(): number {
    return this.streams.size
  }

  /** The server's side: open a stream, or why nothing was sent. */
  openStream(open: PreviewOpen, handler: PreviewStreamHandler): PreviewStream | PreviewNotOpened {
    if (this.over) return 'tunnel-closed'
    if (!PreviewOpen.safeParse(open).success) return 'bad-request'
    const frame = encodePreviewJson(PREVIEW_FRAME.open, this.nextId, open)
    if (frame.byteLength > PREVIEW_MAX_HEAD_BYTES) return 'too-large'
    const bodiless = open.kind === 'http' && !open.body
    const stream = new PreviewStream(this.nextId, open.kind, this, handler, bodiless)
    this.nextId += 1
    this.streams.set(stream.id, stream)
    this.transmit(frame)
    return stream.closed ? 'tunnel-closed' : stream
  }

  receive(bytes: Uint8Array): void {
    if (this.over) return
    const frame = decodePreviewFrame(bytes)
    if (frame === undefined) {
      this.broken('a frame that is none')
      return
    }
    if (frame.type === PREVIEW_FRAME.open) {
      this.opened(frame.stream, frame.payload)
      return
    }
    const stream = this.streams.get(frame.stream)
    // A stream this side already ended: the peer had not heard yet.
    if (stream === undefined) return
    if (!stream.receive(frame.type, frame.payload))
      this.broken(`an unexpected frame of type ${frame.type}`)
  }

  private opened(id: number, payload: Uint8Array): void {
    const onOpen = this.options.onOpen
    const open = previewJson(PreviewOpen, payload)
    if (onOpen === undefined || open === undefined || id <= this.lastOpened) {
      this.broken('a stream that may not be opened')
      return
    }
    this.lastOpened = id
    onOpen(open, (handler) => {
      const bodiless = open.kind === 'http' && !open.body
      const stream = new PreviewStream(id, open.kind, this, handler, false, bodiless)
      this.streams.set(id, stream)
      return stream
    })
  }

  /** The socket is gone: every stream ends. */
  end(reason: string): void {
    if (this.over) return
    this.over = true
    for (const stream of [...this.streams.values()]) stream.finish({ kind: 'tunnel', reason })
  }

  private broken(reason: string): void {
    this.end(reason)
    this.options.onBroken(reason)
  }

  /** @internal A stream's frame, straight to the socket. */
  transmit(frame: Uint8Array<ArrayBuffer>): void {
    if (this.over) return
    if (!this.options.socket.send(frame)) this.broken('the socket took no more')
  }

  /** @internal */
  forget(stream: PreviewStream): void {
    this.streams.delete(stream.id)
    this.sockets.delete(stream)
    this.bodies.delete(stream)
  }

  /** @internal A stream may have something to send. */
  ready(stream: PreviewStream): void {
    if (!stream.sendable) return
    ;(stream.kind === 'websocket' ? this.sockets : this.bodies).add(stream)
    this.pump()
  }

  private pump(): void {
    if (this.pumping || this.waiting) return
    this.pumping = true
    try {
      while (!this.over) {
        const line = this.sockets.size > 0 ? this.sockets : this.bodies
        const [stream] = line
        if (stream === undefined) return
        if (this.options.socket.bufferedAmount() >= SOCKET_HIGH_WATER_BYTES) {
          this.waiting = true
          this.options.socket.onceDrained(() => {
            this.waiting = false
            this.pump()
          })
          return
        }
        // To the back of its line, or out of it when it has nothing more to send now.
        line.delete(stream)
        stream.sendNext()
        if (stream.sendable) line.add(stream)
      }
    } finally {
      this.pumping = false
    }
  }
}
