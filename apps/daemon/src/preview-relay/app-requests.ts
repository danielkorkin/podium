/**
 * ONE STREAM OF A PREVIEW, SERVED BY THE APP ON THIS MACHINE (POD-25): an HTTP request or a
 * WebSocket over a connection of `app-connection.ts`. The port is the tunnel's; nothing in a
 * stream can change it, and nothing here follows a redirect.
 *
 * The app is spoken to as `localhost:<port>`: Vite answers 403 to any other `Host`. `Origin` and
 * `Referer` are the server's to rewrite, as only it knows the preview's own address.
 *
 * `X-Forwarded-Proto` is always sent, for what must never happen: a tunnel that reaches a Podium
 * server. Podium trusts a request from its own computer, and never one with that header
 * (`readiness-boundary.ts`, PROXY_ONLY_HEADERS), so such a request is a stranger's there.
 */
import { type ClientRequest, type IncomingMessage, request } from 'node:http'
import type { Socket } from 'node:net'
import {
  PREVIEW_MAX_MESSAGE_BYTES,
  type PreviewHeaders,
  type PreviewOpen,
  previewClose,
  previewEndToEndHeaders,
} from '@podium/protocol'
import type { PreviewStream, PreviewStreamHandler } from '@podium/runtime/preview-mux'
import WebSocket, { type RawData } from 'ws'
import { type AppConnector, AppFailure } from './app-connection'

const HANDSHAKE_TIMEOUT_MS = 30_000

/** The WebSocket client writes these itself. */
const HANDSHAKE = /^sec-websocket-(key|version|extensions|protocol|accept)$/i
/** Set below, whatever the request says. */
const REPLACED = /^(host|x-forwarded-proto)$/i

type Attach = (handler: PreviewStreamHandler) => PreviewStream

const toApp = (headers: PreviewHeaders, port: number): PreviewHeaders => [
  ['Host', `localhost:${port}`],
  ['X-Forwarded-Proto', 'http'],
  ...previewEndToEndHeaders(headers).filter(([name]) => !REPLACED.test(name)),
]

function failed(stream: PreviewStream, error: unknown): void {
  if (error instanceof AppFailure) {
    stream.reset(error.code, error.message)
    return
  }
  const code = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : ''
  stream.reset('app-failed', `The app broke the connection off${code}.`)
}

export function serveHttp(
  open: Extract<PreviewOpen, { kind: 'http' }>,
  app: AppConnector,
  attach: Attach,
): void {
  let upstream: ClientRequest | undefined
  const stream = attach({
    // Returned to the browser's side once the app took it.
    data: (piece) => upstream?.write(piece, () => stream.consumed(piece.byteLength)),
    end: () => upstream?.end(),
    ended: () => upstream?.destroy(),
  })
  const ask = () =>
    new Promise<IncomingMessage>((answered, broke) => {
      const sent = request({
        agent: app.agent,
        host: '127.0.0.1',
        port: app.port,
        method: open.method,
        path: open.path,
        // One flat list: order and repeats stay as the browser sent them.
        headers: toApp(open.headers, app.port).flat(),
      })
      upstream = sent
      sent.once('response', answered)
      sent.on('error', broke)
      if (!open.body) sent.end()
      else sent.flushHeaders()
    })
  void (async () => {
    try {
      const response = await ask().catch((error: unknown) => {
        // A kept-alive connection the app was just closing. A read is safe to ask again, once.
        const again = !open.body && /^(GET|HEAD)$/.test(open.method) && !stream.closed
        if (!again || error instanceof AppFailure) throw error
        return ask()
      })
      const pairs: [string, string][] = []
      for (let i = 0; i + 1 < response.rawHeaders.length; i += 2)
        pairs.push([response.rawHeaders[i] as string, response.rawHeaders[i + 1] as string])
      const sent = stream.sendHead({
        kind: 'http',
        status: response.statusCode ?? 502,
        statusText: (response.statusMessage ?? '').slice(0, 1_024),
        headers: previewEndToEndHeaders(pairs),
      })
      if (!sent) {
        response.destroy()
        return
      }
      // One chunk at a time: the app is read no faster than the browser takes it.
      for await (const chunk of response) if (!(await stream.write(chunk as Buffer))) return
      if (!response.complete) throw new Error('the answer was cut short')
      stream.end()
    } catch (error) {
      failed(stream, error)
    }
  })()
}

export function serveWebSocket(
  open: Extract<PreviewOpen, { kind: 'websocket' }>,
  app: AppConnector,
  attach: Attach,
): void {
  let socket: WebSocket | undefined
  const stream = attach({
    message: (message) =>
      new Promise<void>((taken) => {
        if (socket?.readyState !== WebSocket.OPEN) return taken()
        socket.send(message, { binary: typeof message !== 'string', compress: false }, () =>
          taken(),
        )
      }),
    ended: (why) => {
      if (why.kind !== 'close') {
        socket?.terminate()
        return
      }
      const { code, reason } = previewClose(why.close.code, why.close.reason)
      if (code === undefined) socket?.close()
      else socket?.close(code, reason)
    },
  })
  const headers = Object.fromEntries(
    toApp(open.headers, app.port).filter(([name]) => !HANDSHAKE.test(name)),
  )

  void (async () => {
    let connection: Socket | undefined
    try {
      const made = await app.connect()
      connection = made
      if (stream.closed) {
        made.destroy()
        return
      }
      const opening = new WebSocket(`ws://localhost:${app.port}${open.path}`, [...open.protocols], {
        createConnection: () => made,
        headers,
        maxPayload: PREVIEW_MAX_MESSAGE_BYTES,
        perMessageDeflate: false,
        handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
        followRedirects: false,
      })
      socket = opening
      let waiting = 0
      opening.on('message', (data: RawData, binary: boolean) => {
        const bytes = Array.isArray(data)
          ? Buffer.concat(data)
          : data instanceof ArrayBuffer
            ? Buffer.from(data)
            : data
        waiting += bytes.byteLength
        // A page that stopped reading: the app's messages are not kept without end.
        if (waiting > PREVIEW_MAX_MESSAGE_BYTES) {
          stream.reset('too-large', 'The page does not keep up with the app.')
          opening.terminate()
          return
        }
        void stream.sendMessage(binary ? bytes : bytes.toString('utf8')).then(() => {
          waiting -= bytes.byteLength
        })
      })
      opening.once('open', () => {
        if (!stream.sendHead({ kind: 'websocket', protocol: opening.protocol })) opening.terminate()
      })
      opening.once('unexpected-response', (_request, answer) => {
        stream.reset(
          'app-refused',
          `The app declined the WebSocket with status ${answer.statusCode ?? 'unknown'}.`,
        )
        opening.terminate()
      })
      opening.on('error', (error) => failed(stream, error))
      opening.on('close', (code, reason) =>
        stream.close(previewClose(code, Buffer.from(reason).toString())),
      )
    } catch (error) {
      // The WebSocket client throws on a subprotocol or a header it cannot send.
      connection?.destroy()
      failed(stream, error)
    }
  })()
}
