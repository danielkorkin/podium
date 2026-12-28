/**
 * WHERE LIVE PREVIEWS ARE SERVED (POD-16): a listener of its own, which answers nothing but
 * previews. The request's hostname names the preview (`address.ts`) and is the whole check; no
 * cookie, header or path of Podium's means anything here, and none of Podium's routes exist.
 *
 * It always listens on this computer. With a preview domain or a second port it also listens where
 * the server does, for the proxy that holds the certificate. On the second port a cookie names the
 * preview instead (`second-port.ts`).
 *
 * SAFARI AND `*.localhost`. A WebKit browser lets a page there set a cookie for all of
 * `localhost`, so an app in a tab of its own could plant Podium's sign-in cookie (tested, POD-16;
 * Chromium refuses such a cookie). In Podium's frame it cannot, nor can it leave the frame. So
 * WebKit gets such a preview in a frame only, and a page load it does not explain counts as a tab.
 */
import { createLogger } from '@podium/logger'
import {
  isWebKitAgent,
  PREVIEW_MAX_MESSAGE_BYTES,
  PREVIEW_PAGE_SCRIPT_PATH,
  previewClose,
} from '@podium/protocol'
import {
  type NativeServer,
  type NativeServerWebSocket,
  type NativeWebSocketHandler,
  serveNative,
} from '../../gateway/native-socket'
import { isLoopbackAddress } from '../../readiness-boundary'
import { type PreviewBase, previewOfHost } from './address'
import type { LivePreview, PreviewAddresses } from './live-previews'
import { askedPlain, isPageLoad, pageScriptAnswer, withPageScript } from './page-script'
import { PreviewRefusal, type PreviewSocket, PreviewStreamError } from './relay'
import { previewResponseHeaders } from './response-headers'
import type { SecondPort } from './second-port'

const log = createLogger('server:preview')

/** A person may send an app a big file. */
const MAX_REQUEST_BYTES = 4 * 1024 ** 3
/** Written to a browser and not yet taken: the app waits above it. */
const SLOW_BROWSER_BYTES = 1024 * 1024
/** Taken from a browser and not yet gone to the machine. Bun cannot stop a browser that sends. */
const MAX_WAITING_BYTES = 2 * PREVIEW_MAX_MESSAGE_BYTES

export interface PreviewListenerOptions {
  find(label: string, kind: PreviewBase['kind']): LivePreview | undefined
  readonly domain?: string
  readonly secondPort?: SecondPort
  /** Default: any free port. */
  readonly port?: number
  /** The server's own listening address, used with a domain or a second port. */
  readonly host: string
}

export interface PreviewListener {
  addresses(): PreviewAddresses
  stop(): Promise<void>
}

const page = (status: number, title: string, text: string, headers: Record<string, string> = {}) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>:root{color-scheme:light dark;font:15px/1.5 system-ui,sans-serif}body{max-width:34rem;margin:18vh auto 0;padding:0 1.5rem}h1{font-size:1.1rem;margin:0 0 .4rem}p{margin:0;opacity:.75}</style><h1>${title}</h1><p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</p></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        ...headers,
      },
    },
  )

function pageOfItsOwn(headers: Headers): boolean {
  const destination = headers.get('sec-fetch-dest')
  if (destination !== null) return destination === 'document'
  return /\btext\/html\b/.test(headers.get('accept') ?? '')
}

/** What a person reads when the app's answer cannot be had. */
function failed(error: unknown, port: number): Response {
  if (error instanceof PreviewRefusal)
    return page(error.reason === 'forbidden' ? 403 : 502, 'No preview', error.message)
  const code = error instanceof PreviewStreamError ? error.code : undefined
  // An app that is still starting: the page asks again by itself.
  if (code === 'app-unreachable')
    return page(502, 'Nothing answers yet', `No app answers on port ${port}. Trying again.`, {
      refresh: '3',
    })
  if (code === undefined) log.warn('a preview request failed', { err: error })
  return page(
    code === 'busy' ? 503 : 502,
    'The preview did not load',
    error instanceof PreviewStreamError ? error.message : 'The server could not reach the app.',
  )
}

/** The body, and `done` once: when it was read, broke off, or nobody wants it any more. */
function untilRead(body: ReadableStream<Uint8Array>, done: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await reader.read()
          if (!next.done) return controller.enqueue(next.value)
          done()
          controller.close()
        } catch (error) {
          done()
          controller.error(error)
        }
      },
      async cancel(reason) {
        done()
        await reader.cancel(reason)
      },
    },
    { highWaterMark: 0 },
  )
}

/** One browser WebSocket and the app's, joined. */
class Joined {
  app: PreviewSocket | undefined
  private browser: NativeServerWebSocket<Joined> | undefined
  private open: () => void = () => {}
  private readonly opened = new Promise<void>((resolve) => {
    this.open = resolve
  })
  private drained: (() => void)[] = []
  private waiting = 0
  private gone = false

  constructor(private readonly done: () => void) {}

  // The app's side.
  async toBrowser(message: string | Uint8Array): Promise<void> {
    await this.opened
    const browser = this.browser
    if (this.gone || !browser) throw new Error('the browser is gone')
    const sent =
      typeof message === 'string'
        ? browser.sendText(message, false)
        : browser.sendBinary(message, false)
    if (sent === 0) throw new Error('the browser is gone')
    if (browser.getBufferedAmount() > SLOW_BROWSER_BYTES)
      await new Promise<void>((resolve) => this.drained.push(resolve))
  }

  async appClosed(code: number | undefined, reason: string): Promise<void> {
    await this.opened
    this.end()
    this.browser?.close(code, reason)
  }

  // The browser's side.
  attached(browser: NativeServerWebSocket<Joined>): void {
    this.browser = browser
    this.open()
  }

  toApp(message: string | Uint8Array): void {
    if (this.gone) return
    const size = message.length
    this.waiting += size
    if (this.waiting > MAX_WAITING_BYTES) {
      this.fail()
      return
    }
    this.app?.send(message).then(
      () => {
        this.waiting -= size
      },
      () => this.fail(),
    )
  }

  drain(): void {
    for (const resume of this.drained.splice(0)) resume()
  }

  browserClosed(code: number | undefined, reason: string | undefined): void {
    if (this.gone) return
    this.end()
    const close = previewClose(code, reason)
    this.app?.close(close.code, close.reason)
  }

  /** The upgrade did not happen. */
  abandon(): void {
    this.open()
    this.browserClosed(1001, '')
  }

  private fail(): void {
    this.browserClosed(1001, '')
    this.browser?.terminate()
  }

  private end(): void {
    this.gone = true
    this.drain()
    this.done()
  }
}

const WEBSOCKET: NativeWebSocketHandler<Joined> = {
  data: undefined as never,
  perMessageDeflate: false,
  maxPayloadLength: PREVIEW_MAX_MESSAGE_BYTES,
  backpressureLimit: MAX_WAITING_BYTES,
  closeOnBackpressureLimit: false,
  idleTimeout: 120,
  sendPings: true,
  open: (socket) => socket.data.attached(socket),
  message: (socket, message) => socket.data.toApp(message),
  pong: () => {},
  drain: (socket) => socket.data.drain(),
  close: (socket, code, reason) => socket.data.browserClosed(code, reason),
}

async function webSocket(
  request: Request,
  server: NativeServer<Joined>,
  preview: LivePreview,
  path: string,
): Promise<Response | undefined> {
  const joined = new Joined(preview.use())
  try {
    const tunnel = await preview.tunnel()
    joined.app = await tunnel.connect({
      path,
      headers: [...request.headers],
      protocols: (request.headers.get('sec-websocket-protocol') ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
      onMessage: (message) => joined.toBrowser(message),
      onClose: ({ code, reason }) => void joined.appClosed(code, reason),
      signal: AbortSignal.any([request.signal, preview.signal]),
    })
    const { protocol } = joined.app
    if (
      server.upgrade(request, {
        data: joined,
        ...(protocol ? { headers: { 'sec-websocket-protocol': protocol } } : {}),
      })
    )
      return undefined
    joined.abandon()
    return new Response('Expected a WebSocket', { status: 400 })
  } catch (error) {
    joined.abandon()
    return failed(error, preview.input.port)
  }
}

async function http(request: Request, preview: LivePreview, path: string): Promise<Response> {
  const done = preview.use()
  const pageLoad = isPageLoad(request)
  try {
    const tunnel = await preview.tunnel()
    const answer = await tunnel.fetch({
      method: request.method,
      path,
      headers: pageLoad ? askedPlain([...request.headers]) : [...request.headers],
      body: request.body,
      signal: AbortSignal.any([request.signal, preview.signal]),
    })
    const headers = new Headers()
    for (const [name, value] of previewResponseHeaders(answer.headers, {
      origin: preview.origin,
      port: preview.input.port,
      frameAncestors: preview.frameAncestors,
    }))
      headers.append(name, value)
    if (!answer.body) done()
    const body =
      answer.body && pageLoad
        ? withPageScript(headers, answer.body, preview.frameAncestors)
        : answer.body
    return new Response(body && untilRead(body, done), {
      status: answer.status,
      statusText: answer.statusText,
      headers,
    })
  } catch (error) {
    done()
    return failed(error, preview.input.port)
  }
}

/** Answer one request of the preview port. Exported for its test. */
export async function servePreview(
  request: Request,
  server: NativeServer<Joined>,
  options: Pick<PreviewListenerOptions, 'find' | 'domain' | 'secondPort'>,
): Promise<Response | undefined> {
  const { secondPort } = options
  if (secondPort?.owns(request.headers.get('host'))) {
    const preview = await secondPort.route(request)
    return preview instanceof Response ? preview : await answer(request, server, preview)
  }
  const named = previewOfHost(request.headers.get('host'), options.domain)
  const preview = named && options.find(named.label, named.kind)
  // `*.localhost` is this computer's own name for itself: nobody else has a reason to use it.
  const elsewhere =
    named?.kind === 'localhost' &&
    (!isLoopbackAddress(server.requestIP?.(request)?.address) ||
      request.headers.has('x-forwarded-for') ||
      request.headers.has('forwarded'))
  // One answer for a preview that ended and for a name that never was one.
  if (!preview || elsewhere)
    return page(404, 'This preview has ended', 'Open it again from Podium.')
  if (
    named?.kind === 'localhost' &&
    isWebKitAgent(request.headers.get('user-agent') ?? '') &&
    pageOfItsOwn(request.headers)
  )
    return page(
      403,
      'Open this preview in Podium',
      'In Safari, an app in its own tab here could sign you out of Podium or into another account. Use the preview pane in Podium, or open this address in Chrome or Firefox.',
    )
  return await answer(request, server, preview)
}

async function answer(
  request: Request,
  server: NativeServer<Joined>,
  preview: LivePreview,
): Promise<Response | undefined> {
  const url = new URL(request.url)
  const path = url.pathname + url.search
  if (url.pathname === PREVIEW_PAGE_SCRIPT_PATH) return pageScriptAnswer()
  return request.headers.get('upgrade')?.toLowerCase() === 'websocket'
    ? await webSocket(request, server, preview, path)
    : await http(request, preview, path)
}

/** Every address to listen on. One that covers all of them stands for the others. */
function addressesFor(host: string, proxied: boolean): readonly string[] {
  if (!proxied || isLoopbackAddress(host) || host === 'localhost') return ['127.0.0.1', '::1']
  if (host === '::') return ['::']
  return host === '0.0.0.0' ? ['0.0.0.0', '::1'] : ['127.0.0.1', '::1', host]
}

/**
 * Listen for previews. A port that cannot be had costs the previews, never the server: they
 * answer that they are unavailable, and the log says why.
 */
export function listenForPreviews(options: PreviewListenerOptions): PreviewListener {
  const hosts = addressesFor(
    options.host,
    options.domain !== undefined || options.secondPort !== undefined,
  )
  const serve = (hostname: string, port: number) =>
    serveNative<Joined>({
      hostname,
      port,
      // An event stream may be silent for as long as it likes; its preview's end ends it.
      idleTimeout: 0,
      maxRequestBodySize: MAX_REQUEST_BYTES,
      websocket: WEBSOCKET,
      fetch: (request, server) => servePreview(request, server, options),
    })
  let servers: NativeServer<Joined>[] = []
  let port: number | undefined
  // A free port of one address may be taken on another one: ask for a new one then.
  for (let tries = options.port === undefined ? 5 : 1; tries > 0 && port === undefined; tries--) {
    try {
      for (const host of hosts) {
        try {
          servers.push(serve(host, servers[0]?.port ?? options.port ?? 0))
        } catch (error) {
          // A computer without IPv6 has no `::1`, and its browsers do not try it.
          const code = (error as { code?: string }).code
          if (host !== '::1' || code === 'EADDRINUSE') throw error
        }
      }
      port = servers[0]?.port
    } catch (error) {
      for (const server of servers.splice(0)) void server.stop(true)
      if (tries === 1)
        log.error('live previews are off: their port could not be opened', {
          err: error,
          port: options.port,
        })
    }
  }
  if (port !== undefined) log.info('serving live previews', { port, hosts, domain: options.domain })
  return {
    addresses: () =>
      port === undefined
        ? {}
        : {
            localPort: port,
            ...(options.domain ? { domain: options.domain } : {}),
            ...(options.secondPort ? { secondPort: options.secondPort } : {}),
          },
    stop: async () => {
      port = undefined
      const stopping = servers
      servers = []
      await Promise.all(stopping.map((server) => server.stop(true)))
    },
  }
}
