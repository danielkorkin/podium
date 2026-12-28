/**
 * LIVE PREVIEW TRAFFIC (POD-25): a running app's pages and hot reload, from the machine it runs
 * on to the server.
 *
 * The machine's link carries one message, {@link PreviewConnectRequest}: "dial the preview socket
 * with this one-use ticket, for this port". The traffic itself goes over that second socket
 * ({@link PREVIEW_STREAM_PATH}), so a page load never waits in front of a terminal. One socket is
 * one open preview, and carries many streams: an HTTP request, or a WebSocket.
 *
 * A frame is `[u8 type][u32be stream id][payload]`, always binary. The server opens every stream
 * and numbers it; the daemon only answers. The port is the connect message's, never a frame's, so
 * no stream can name another one.
 *
 * FLOW CONTROL. Each stream may have {@link PREVIEW_WINDOW_BYTES} sent and not yet consumed, in
 * each direction. The receiver returns the bytes with `window` once its own reader took them. A
 * body is cut into pieces of at most {@link PREVIEW_PIECE_BYTES}.
 */
import { MachineIdField } from '@podium/model'
import { z } from 'zod'
import { ApprovalHash, ProjectCommandsGrant, ProjectCommandsReview } from '../project-commands'
import { utf8Decoder, utf8Encoder } from '../utf8'

/** The daemon's dial, on a machine process. */
export const PREVIEW_STREAM_PATH = '/preview-stream'

export const PREVIEW_PIECE_BYTES = 64 * 1024
export const PREVIEW_WINDOW_BYTES = 256 * 1024
/** Requests of one preview that run at once; more wait in line on the server. */
export const PREVIEW_MAX_REQUESTS = 64
/** Requests of one preview that may wait in that line. */
export const PREVIEW_MAX_WAITING = 512
/** Open WebSockets of one preview. */
export const PREVIEW_MAX_SOCKETS = 32
/** One whole WebSocket message, which is put together before it is delivered. */
export const PREVIEW_MAX_MESSAGE_BYTES = 32 * 1024 * 1024
/** The JSON of an `open` or a `head`: a request's or an answer's first line and headers. */
export const PREVIEW_MAX_HEAD_BYTES = 256 * 1024

export const PreviewAddress = z.enum(['127.0.0.1', '::1'])
export type PreviewAddress = z.infer<typeof PreviewAddress>

/**
 * How the port was chosen. `detected`: found as an app of this checkout, and the machine checks
 * that it still is before every connection. `typed`: a person named it (Docker), so only the
 * ports nobody may preview are refused.
 */
export const PreviewPortChoice = z.discriminatedUnion('how', [
  z.object({ how: z.literal('detected'), checkout: z.string().min(1).max(4096) }),
  z.object({ how: z.literal('typed') }),
])
export type PreviewPortChoice = z.infer<typeof PreviewPortChoice>

/** Server to daemon, live control `preview.connect`: open the preview socket. */
export const PreviewConnectRequest = z.object({
  /** 256 random bits, good for one dial within seconds. */
  ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  port: z.number().int().min(1).max(65_535),
  /** The loopback address the app listens on, when known. Absent: IPv4, then IPv6. */
  address: PreviewAddress.optional(),
  chosen: PreviewPortChoice,
})
export type PreviewConnectRequest = z.infer<typeof PreviewConnectRequest>

export const PreviewConnectAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string().max(2_000) }),
])
export type PreviewConnectAnswer = z.infer<typeof PreviewConnectAnswer>

/** Header names and values in their order, repeats kept (`set-cookie`). */
export const PreviewHeaders = z.array(z.tuple([z.string(), z.string()])).max(1_000)
export type PreviewHeaders = z.infer<typeof PreviewHeaders>

/** Headers of one connection, not of the message (RFC 9110 7.6.1); each side makes its own. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** The headers that go on: without the connection's own and those its `Connection` names. */
export function previewEndToEndHeaders(headers: PreviewHeaders): PreviewHeaders {
  const dropped = new Set(HOP_BY_HOP)
  for (const [name, value] of headers)
    if (name.toLowerCase() === 'connection')
      for (const named of value.split(',')) dropped.add(named.trim().toLowerCase())
  return headers.filter(([name]) => !dropped.has(name.toLowerCase()))
}

/**
 * Any HTTP token (RFC 9110 5.6.2). Not CONNECT, in any case: it asks for a raw connection, whose
 * answer is no HTTP response.
 */
const Method = z.string().regex(/^(?!connect$)[!#$%&'*+.^_`|~0-9a-z-]{1,256}$/i)
const Path = z.string().regex(/^\/[^\s#]*$/)

export const PreviewOpen = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('http'),
    method: Method,
    path: Path,
    headers: PreviewHeaders,
    /** A body follows, as `data` and then `end`. */
    body: z.boolean(),
  }),
  z.object({
    kind: z.literal('websocket'),
    path: Path,
    headers: PreviewHeaders,
    protocols: z.array(z.string().min(1).max(256)).max(32),
  }),
])
export type PreviewOpen = z.infer<typeof PreviewOpen>

export const PreviewHead = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('http'),
    status: z.number().int().min(200).max(599),
    statusText: z.string().max(1_024),
    headers: PreviewHeaders,
  }),
  z.object({ kind: z.literal('websocket'), protocol: z.string().max(256) }),
])
export type PreviewHead = z.infer<typeof PreviewHead>

/**
 * Why a stream ended early.
 * - `cancelled`: the reader went away.
 * - `app-unreachable`: nothing answers on the port.
 * - `port-refused`: the machine's check of the port said no: Podium's own, or another program's now.
 * - `app-refused`: the app declined the WebSocket; the message has its status.
 * - `app-failed`: the app broke the connection off, or answered something unreadable.
 * - `too-large`: headers or a WebSocket message over the limit.
 */
export const PREVIEW_RESET_CODES = [
  'cancelled',
  'app-unreachable',
  'port-refused',
  'app-refused',
  'app-failed',
  'too-large',
] as const
export type PreviewResetCode = (typeof PREVIEW_RESET_CODES)[number]
export const PreviewReset = z.object({
  code: z.enum(PREVIEW_RESET_CODES).catch('app-failed'),
  message: z.string().max(2_000),
})
export type PreviewReset = z.infer<typeof PreviewReset>

/** A WebSocket's closing handshake. `code` is absent when none was given. */
export const PreviewClose = z.object({
  code: z.number().int().min(1_000).max(4_999).optional(),
  reason: z.string().max(123),
})
export type PreviewClose = z.infer<typeof PreviewClose>

const MAX_CLOSE_REASON_BYTES = 123

/**
 * A closing handshake that may be sent on: RFC 6455 reserves some codes for what a socket reports
 * and never sends, and clients throw on them. 1006 and 1015 (the connection broke) become 1001,
 * any other reserved code none at all. The reason is cut to the 123 bytes a close frame holds.
 */
export function previewClose(code: number | undefined, reason = ''): PreviewClose {
  let cut = reason.slice(0, MAX_CLOSE_REASON_BYTES)
  while (utf8Encoder.encode(cut).byteLength > MAX_CLOSE_REASON_BYTES) cut = cut.slice(0, -1)
  if (code === 1006 || code === 1015) return { code: 1001, reason: cut }
  const sendable =
    code !== undefined &&
    ((code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005) ||
      (code >= 3000 && code <= 4999))
  return { ...(sendable ? { code } : {}), reason: cut }
}

/** The frame types; the number is the first byte on the wire. */
export const PREVIEW_FRAME = {
  /** Server to daemon: {@link PreviewOpen}. */
  open: 1,
  /** Daemon to server: {@link PreviewHead}, once, before any data. */
  head: 2,
  /** A piece of an HTTP body. */
  data: 3,
  /** A piece of a text or binary WebSocket message; the `last` form ends the message. */
  text: 4,
  textLast: 5,
  binary: 6,
  binaryLast: 7,
  /** The sender's HTTP body is complete. */
  end: 8,
  /** u32be: this many bytes were consumed, so as many more may be sent. */
  window: 9,
  /** {@link PreviewReset}: the stream is over in both directions. */
  reset: 10,
  /** {@link PreviewClose}: a WebSocket closed. The stream is over in both directions. */
  close: 11,
} as const
export type PreviewFrameType = (typeof PREVIEW_FRAME)[keyof typeof PREVIEW_FRAME]

export const PREVIEW_FRAME_HEADER_BYTES = 5
const LAST_TYPE = Math.max(...Object.values(PREVIEW_FRAME))

export interface PreviewFrame {
  readonly type: PreviewFrameType
  readonly stream: number
  readonly payload: Uint8Array
}

export function encodePreviewFrame(
  type: PreviewFrameType,
  stream: number,
  payload?: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const frame = new Uint8Array(PREVIEW_FRAME_HEADER_BYTES + (payload?.byteLength ?? 0))
  frame[0] = type
  new DataView(frame.buffer).setUint32(1, stream)
  if (payload) frame.set(payload, PREVIEW_FRAME_HEADER_BYTES)
  return frame
}

export function encodePreviewJson(
  type: PreviewFrameType,
  stream: number,
  value: PreviewOpen | PreviewHead | PreviewReset | PreviewClose,
): Uint8Array<ArrayBuffer> {
  return encodePreviewFrame(type, stream, utf8Encoder.encode(JSON.stringify(value)))
}

export function encodePreviewWindow(stream: number, bytes: number): Uint8Array<ArrayBuffer> {
  const payload = new Uint8Array(4)
  new DataView(payload.buffer).setUint32(0, bytes)
  return encodePreviewFrame(PREVIEW_FRAME.window, stream, payload)
}

/** The frame, or undefined when it is none. The payload is a view of `bytes`. */
export function decodePreviewFrame(bytes: Uint8Array): PreviewFrame | undefined {
  if (bytes.byteLength < PREVIEW_FRAME_HEADER_BYTES) return undefined
  const type = bytes[0] as number
  if (type < 1 || type > LAST_TYPE) return undefined
  return {
    type: type as PreviewFrameType,
    stream: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1),
    payload: bytes.subarray(PREVIEW_FRAME_HEADER_BYTES),
  }
}

export function previewWindowBytes(payload: Uint8Array): number | undefined {
  if (payload.byteLength !== 4) return undefined
  return new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0)
}

/** A JSON payload in its shape, or undefined. */
export function previewJson<S extends z.ZodTypeAny>(
  shape: S,
  payload: Uint8Array,
): z.output<S> | undefined {
  if (payload.byteLength > PREVIEW_MAX_HEAD_BYTES) return undefined
  try {
    const parsed = shape.safeParse(JSON.parse(utf8Decoder.decode(payload)))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

// --- What a client app asks and is told (`previews.open`, the topic `preview.view`) ------------

export const PreviewOpenInput = z.object({
  machineId: MachineIdField,
  /** The checkout the preview belongs to: its removal ends the preview. */
  root: z.string().min(1).max(4_096),
  port: z.number().int().min(1).max(65_535),
  /** `detected`: from `checkout.ports`, and checked again on the machine. `typed`: by the person. */
  how: z.enum(['detected', 'typed']),
})
export type PreviewOpenInput = z.infer<typeof PreviewOpenInput>

export type PreviewOpenAnswer =
  | {
      readonly ok: true
      /** Where a browser shows the app. WHOEVER HAS IT SEES THE APP until the preview ends. */
      readonly url: string
      /** Hold the topic `preview.view` of this id for as long as the preview is on screen. */
      readonly viewId: string
      /**
       * At `*.localhost`: only a browser on the server's computer reaches it. A WebKit browser
       * there shows it in Podium's frame only, and keeps none of the app's cookies.
       */
      readonly thisComputerOnly: boolean
      /** `url` opens the app once, in one browser. Ask again for another one. */
      readonly oneUse?: true
    }
  | {
      readonly ok: false
      /**
       * - `no-access`: no `use` of the machine, or no such checkout.
       * - `needs-domain`: this device cannot reach a preview until an administrator sets a domain.
       * - `unavailable`: this server serves no previews; the message says why.
       */
      readonly reason: 'no-access' | 'needs-domain' | 'unavailable'
      readonly message: string
    }

/** `preview.view`: whether the preview is still there. `ended` is final: open another one. */
export const PreviewViewPayload = z.object({
  state: z.enum(['open', 'ended']),
  /** Why it ended, for the person, when opening it again by itself would be wrong. */
  message: z.string().max(400).optional(),
})
export type PreviewViewPayload = z.infer<typeof PreviewViewPayload>

/** WebKit under any name: every browser on an iPhone is one, and none of them says `Chrome/`. */
export const isWebKitAgent = (userAgent: string): boolean =>
  /AppleWebKit\//.test(userAgent) && !/ (?:Headless)?(?:Chrome|Chromium)\//.test(userAgent)

// --- The project's own run command (`previews.run`, the live control `preview.run`) ------------

/** The last lines a running app wrote, as `checkout.ports` carries them. */
export const PROJECT_APP_OUTPUT_CHARS = 4_000

/** The app Podium started in a checkout with the project's `run` command. */
export const ProjectApp = z.object({
  /** `ended`: by itself. One a person stopped is not told of any more. */
  state: z.enum(['running', 'ended']),
  /** It ended because Podium did, on this machine: an update, a restart, a crash. */
  restarted: z.boolean().optional(),
  /** Absent when a signal ended it. */
  exitCode: z.number().int().optional(),
  output: z.string().max(PROJECT_APP_OUTPUT_CHARS),
})
export type ProjectApp = z.infer<typeof ProjectApp>

const Action = z.enum(['read', 'start', 'stop'])

/** Server to daemon, live control `preview.run`. The machine decides with the person's grant. */
export const PreviewRunRequest = z.object({
  root: z.string().min(1).max(4_096),
  /** The project's main checkout, which the command is told. */
  mainCheckout: z.string().min(1).max(4_096),
  action: Action,
  grant: ProjectCommandsGrant,
})
export type PreviewRunRequest = z.infer<typeof PreviewRunRequest>

/** What became of it. Only `ready` means the project's command may run. */
export const PreviewRunAnswer = z.discriminatedUnion('state', [
  /** The project names no command that runs its app on this machine's system. */
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('invalid'), error: z.string().max(2_000) }),
  z.object({ state: z.literal('needs-approval'), review: ProjectCommandsReview }),
  z.object({ state: z.literal('ready') }),
  /** This server or machine cannot; the message says why. */
  z.object({ state: z.literal('refused'), message: z.string().max(2_000) }),
])
export type PreviewRunAnswer = z.infer<typeof PreviewRunAnswer>

export const PreviewRunInput = z.object({
  machineId: MachineIdField,
  root: z.string().min(1).max(4_096),
  action: Action,
  /** The person allows the content with this hash, which the machine must still have. */
  approve: ApprovalHash.optional(),
})
export type PreviewRunInput = z.infer<typeof PreviewRunInput>
