/**
 * A PREVIEW END TO END (POD-25), over real sockets: the relay, the socket plane it is dialled on,
 * the daemon's side, and an app on this machine: a small one, and a real Vite dev server. Each
 * case runs with the machine process dialled directly (hosted) and through the parent process's
 * pipe (self-hosted).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { type AddressInfo, createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { asMachineId } from '@podium/model'
import { PREVIEW_STREAM_PATH, PREVIEW_WINDOW_BYTES } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import type { PreviewPortPolicy } from '../../../../daemon/src/preview-relay/app-connection'
import { PreviewTunnels } from '../../../../daemon/src/preview-relay/tunnels'
import {
  createChildPipe,
  MACHINE_PIPE_FORWARDED_HEADERS,
  withChildPipes,
} from '../../gateway/child-pipe'
import { NATIVE_BACKPRESSURE_LIMIT_BYTES } from '../../gateway/native-socket'
import { attachWebSockets, type WsHandle } from '../../live/gateway/ws-server'
import { testWorkspaceId } from '../../test-support/workspace-binding'
import { bindToRegistry, registryHosts } from '../../test-support/ws-binding'
import { type PreviewAccess, PreviewRelay, type PreviewTunnel } from './relay'

declare const Bun: {
  serve(options: {
    hostname: string
    port: number
    fetch(request: Request, server: unknown): Promise<Response | undefined>
    websocket: unknown
  }): { port: number; stop(force: boolean): void | Promise<void> }
}

/** What this test uses of Vite, which is the web package's dependency. */
interface Vite {
  createServer(config: object): Promise<{
    listen(): Promise<unknown>
    close(): Promise<void>
    httpServer: Server | null
  }>
}

const WORKSPACE = testWorkspaceId('ws_preview')
const ORIGIN = 'https://abc.preview.example'
const closers: (() => unknown)[] = []
let relay: PreviewRelay
let tunnels: PreviewTunnels
let policy: PreviewPortPolicy
let signOut: (credentialId: string) => void

describe.each(['directly', 'through the parent process'])('a preview dialled %s', (way) => {
  beforeEach(() => {
    policy = { refused: async () => undefined }
    const hosts = registryHosts({ sessionStore: { workspaceId: WORKSPACE } } as never)
    signOut = (credentialId) =>
      hosts.live.loaded(WORKSPACE)?.sockets.revokeCredential(credentialId, 4401, 'signed out')
    relay = new PreviewRelay({
      connect: async (_machine, request) => ({
        status: 'answered',
        answer: await tunnels.connect(request),
      }),
    })
    const plane: WsHandle = attachWebSockets(
      hosts,
      { bindWorkspace: bindToRegistry({ sessionStore: { workspaceId: WORKSPACE } }) },
      { previewRelayOf: () => relay, piped: way !== 'directly' },
    )
    const listen = (
      answer: (request: Request, server: never) => Promise<Response | null | undefined>,
      websocket: unknown,
    ): number => {
      const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: async (request, native) => (await answer(request, native as never)) ?? undefined,
        websocket,
      })
      closers.push(() => void server.stop(true))
      return server.port
    }
    let port = listen(plane.handleRequest, plane.websocket)
    if (way !== 'directly') {
      const target = { port, secret: 'fixture' }
      const pipe = createChildPipe({
        name: 'machine',
        target: () => target,
        relayHeaders: () => ({}),
        forwardedHeaders: MACHINE_PIPE_FORWARDED_HEADERS,
        sendQueueMaxBytes: NATIVE_BACKPRESSURE_LIMIT_BYTES,
        reportsPressure: true,
      })
      port = listen(pipe.handleRequest, withChildPipes(plane.websocket))
    }
    tunnels = new PreviewTunnels({
      endpoint: () => `ws://127.0.0.1:${port}${PREVIEW_STREAM_PATH}`,
      ports: {
        refused: async (port) => await policy.refused?.(port),
        check: async (checkout, port) =>
          (await policy.check?.(checkout, port)) ?? { state: 'not-verified' },
      },
    })
    closers.push(() => {
      tunnels.stopAll()
      relay.dispose()
      void plane.close()
    })
  })
  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close()
  })

  const open = (port: number, access: Partial<PreviewAccess> = {}): Promise<PreviewTunnel> =>
    relay.open(
      { machineId: asMachineId('m'), port, chosen: { how: 'typed' }, origin: ORIGIN },
      { maintain: async () => true, ...access },
    )

  async function app(
    answer: Parameters<typeof createServer>[1],
  ): Promise<{ port: number; server: Server }> {
    const server = createServer(answer as never)
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    closers.push(() => {
      server.closeAllConnections()
      server.close()
    })
    return { port: (server.address() as AddressInfo).port, server }
  }

  const get = (tunnel: PreviewTunnel, path: string, headers: [string, string][] = []) =>
    tunnel.fetch({ method: 'GET', path, headers })
  const text = (body: ReadableStream<Uint8Array> | null) => new Response(body).text()

  it('carries a page with its headers, and tells the app it is at localhost', async () => {
    let seen: IncomingMessage | undefined
    const { port } = await app((request, response) => {
      seen = request
      response.writeHead(201, 'Made', [
        ['Set-Cookie', 'a=1'],
        ['Set-Cookie', 'b=2'],
      ] as never)
      response.end('hello')
    })
    const tunnel = await open(port)
    const answer = await get(tunnel, '/a%20b?c=1', [
      ['Host', 'abc.preview.example'],
      ['Origin', ORIGIN],
      ['Cookie', 'podium.session_token=secret; mine=1'],
    ])
    expect([answer.status, answer.statusText]).toEqual([201, 'Made'])
    expect(answer.headers.filter(([name]) => name === 'Set-Cookie')).toHaveLength(2)
    expect(await text(answer.body)).toBe('hello')
    expect(seen?.url).toBe('/a%20b?c=1')
    expect(seen?.headers).toMatchObject({
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
      cookie: 'mine=1',
      'x-forwarded-proto': 'http',
    })
  })

  it('streams a large upload and its answer back unchanged, on one connection or several', async () => {
    const { port } = await app((request, response) => void request.pipe(response))
    const tunnel = await open(port)
    const size = PREVIEW_WINDOW_BYTES * 20 + 3
    const bytes = new Uint8Array(size).map((_, i) => (i * 31) % 251)
    const send = async () => {
      const answer = await tunnel.fetch({
        method: 'POST',
        path: '/',
        headers: [],
        body: new Response(bytes).body,
      })
      return Buffer.from(await new Response(answer.body).arrayBuffer()).equals(bytes)
    }
    expect(await Promise.all([send(), send(), send()])).toEqual([true, true, true])
  })

  it('an unread download stops the app, and small requests pass it by', async () => {
    let written = 0
    const { port } = await app((request, response) => {
      if (request.url === '/small') return void response.end('ok')
      const piece = Buffer.alloc(64 * 1024)
      const more = () => {
        while (!response.destroyed) {
          written += piece.byteLength
          if (!response.write(piece)) return void response.once('drain', more)
        }
      }
      more()
    })
    const tunnel = await open(port)
    const big = await get(tunnel, '/big')
    await vi.waitFor(async () => {
      const before = written
      await new Promise((resolve) => setTimeout(resolve, 150))
      expect(written).toBe(before)
    })
    // The window, and what the kernel's and Node's own buffers take.
    expect(written).toBeLessThan(16 * 1024 * 1024)
    expect(await text((await get(tunnel, '/small')).body)).toBe('ok')
    await big.body?.cancel()
  })

  it('a WebSocket keeps its subprotocol, its messages and its closing code', async () => {
    const { port, server } = await app((_request, response) => void response.end())
    const wss = new WebSocketServer({ server, handleProtocols: () => 'second' })
    wss.on('connection', (socket) => {
      socket.on('message', (data, binary) => {
        if (String(data) === 'bye') socket.close(4002, 'done')
        else socket.send(data, { binary })
      })
    })
    const tunnel = await open(port)
    const got: (string | Uint8Array)[] = []
    const closed = vi.fn()
    const socket = await tunnel.connect({
      path: '/ws',
      headers: [['Origin', ORIGIN]],
      protocols: ['first', 'second'],
      onMessage: (message) => {
        got.push(message)
      },
      onClose: closed,
    })
    expect(socket.protocol).toBe('second')
    const large = 'x'.repeat(PREVIEW_WINDOW_BYTES * 3)
    await socket.send(large)
    await socket.send(new Uint8Array([1, 2, 3]))
    await vi.waitFor(() => expect(got).toHaveLength(2))
    expect(got[0]).toBe(large)
    expect([...(got[1] as Uint8Array)]).toEqual([1, 2, 3])
    await socket.send('bye')
    await vi.waitFor(() => expect(closed).toHaveBeenCalledWith({ code: 4002, reason: 'done' }))
  })

  it('a request no preview can carry is refused alone; any HTTP token is a method', async () => {
    const plain = createTcpServer((socket) => {
      socket.on('error', () => {})
      socket.once('data', (data) => {
        const line = String(data).split('\r\n')[0] as string
        socket.end(
          `HTTP/1.1 200 OK\r\ncontent-length: ${line.length}\r\nconnection: close\r\n\r\n${line}`,
        )
      })
    })
    await new Promise<void>((ready) => plain.listen(0, '127.0.0.1', ready))
    closers.push(() => plain.close())
    const tunnel = await open((plain.address() as AddressInfo).port)
    const ask = (request: object) =>
      tunnel.fetch({ method: 'GET', path: '/', headers: [], ...request })
    const refused = { code: 'bad-request' }
    await expect(ask({ method: 'A B' })).rejects.toMatchObject(refused)
    await expect(ask({ method: 'CONNECT' })).rejects.toMatchObject(refused)
    await expect(
      ask({ headers: Array.from({ length: 1_001 }, () => ['a', 'b']) }),
    ).rejects.toMatchObject(refused)
    await expect(
      tunnel.connect({
        path: '/',
        headers: [],
        protocols: Array.from({ length: 33 }, (_, i) => `p${i}`),
        onMessage: () => {},
        onClose: () => {},
      }),
    ).rejects.toMatchObject(refused)
    expect(tunnel.open).toBe(true)
    // Node's client writes a method in capitals.
    expect(await text((await ask({ method: 'FOO_BAR' })).body)).toBe('FOO_BAR / HTTP/1.1')
    expect(await text((await ask({ method: 'foo' })).body)).toBe('FOO / HTTP/1.1')
  })

  it('an answer no preview can carry fails alone, and its connection is dropped', async () => {
    const dropped = vi.fn()
    const { port } = await app((request, response) => {
      if (request.url === '/ok') return void response.end('ok')
      response.on('close', dropped)
      if (request.url === '/999') response.writeHead(999)
      else for (let i = 0; i < 1_100; i += 1) response.setHeader(`h${i}`, '1')
      // It never ends by itself.
      response.write('x')
    })
    const tunnel = await open(port)
    await expect(get(tunnel, '/999')).rejects.toMatchObject({ code: 'app-failed' })
    await vi.waitFor(() => expect(dropped).toHaveBeenCalledTimes(1))
    // The HTTP client itself keeps the first 1,000 headers, which a preview can carry.
    const many = await get(tunnel, '/headers')
    expect(many.status).toBe(200)
    expect(many.headers.length).toBeLessThanOrEqual(1_000)
    await many.body?.cancel()
    await vi.waitFor(() => expect(dropped).toHaveBeenCalledTimes(2))
    expect(await text((await get(tunnel, '/ok')).body)).toBe('ok')
  })

  it('a WebSocket whose reader fails gives its place back, and says so once', async () => {
    const { port, server } = await app((_request, response) => void response.end())
    const sockets = new WebSocketServer({ server })
    sockets.on('connection', (socket) => socket.send('hello'))
    const tunnel = await open(port)
    const onClose = vi.fn()
    // More than the 32 places.
    for (let i = 1; i <= 34; i += 1) {
      await tunnel.connect({
        path: '/',
        headers: [],
        protocols: [],
        onMessage: () => {
          throw new Error('the page is gone')
        },
        onClose,
      })
      await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(i))
    }
    expect(onClose).toHaveBeenLastCalledWith({ code: 1001, reason: expect.any(String) })
    await vi.waitFor(() => expect(sockets.clients.size).toBe(0))
  })

  it('closing the preview cuts a running download and a WebSocket, on both ends', async () => {
    const left = vi.fn()
    const { port, server } = await app((_request, response) => {
      response.write('start')
      response.on('close', left)
    })
    const wss = new WebSocketServer({ server })
    wss.on('connection', (socket) => socket.on('close', left))
    const tunnel = await open(port)
    const page = await get(tunnel, '/')
    const closed = vi.fn()
    await tunnel.connect({ path: '/', headers: [], protocols: [], onMessage() {}, onClose: closed })
    tunnel.close()
    expect(closed).toHaveBeenCalledOnce()
    await expect(text(page.body)).rejects.toMatchObject({ code: 'tunnel-closed' })
    await vi.waitFor(() => expect(left).toHaveBeenCalledTimes(2))
    expect(tunnels.size).toBe(0)
  })

  it('signing out ends the preview it opened, and no other', async () => {
    const { port } = await app((_request, response) => void response.write('start'))
    const mine = await open(port, { credentialId: 'mine' })
    const other = await open(port, { credentialId: 'other' })
    const page = await get(mine, '/')
    signOut('mine')
    await mine.closed
    await expect(text(page.body)).rejects.toMatchObject({ code: 'tunnel-closed' })
    expect([mine.open, other.open]).toEqual([false, true])
  })

  it('a port that turns forbidden is refused on the next connection of an open preview', async () => {
    const { port } = await app((_request, response) => {
      response.setHeader('connection', 'close')
      response.end('ok')
    })
    const tunnel = await open(port)
    expect(await text((await get(tunnel, '/')).body)).toBe('ok')
    policy = { refused: async () => 'podium' }
    await expect(get(tunnel, '/')).rejects.toMatchObject({ code: 'port-refused' })
    await expect(open(port)).rejects.toMatchObject({ reason: 'refused' })
  })

  it('refuses a dial from a page, and one without a ticket', async () => {
    const url = (
      await (tunnels as unknown as { deps: { endpoint(): string } }).deps.endpoint()
    ).replace('ws:', 'http:')
    const dial = (headers: Record<string, string>) =>
      fetch(url, {
        headers: { upgrade: 'websocket', connection: 'upgrade', ...headers },
      }).then((response) => response.status)
    expect(await dial({ origin: 'https://podium.example' })).toBe(403)
    expect(await dial({})).toBe(401)
  })

  it("reloads a Vite app's module in place: page, module and hot-reload socket", async () => {
    const require = createRequire(resolve(__dirname, '../../../../web/package.json'))
    const vite = (await import(require.resolve('vite'))) as Vite
    const root = mkdtempSync(join(tmpdir(), 'preview-vite-'))
    closers.push(() => rmSync(root, { recursive: true, force: true }))
    const module = join(root, 'main.js')
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/main.js"></script>')
    writeFileSync(module, 'export const v = "one"\nimport.meta.hot.accept()\n')
    const dev = await vite.createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      cacheDir: join(root, '.vite'),
      server: { host: '127.0.0.1', port: 0, watch: { usePolling: true, interval: 50 } },
    })
    await dev.listen()
    closers.push(() => dev.close())
    const tunnel = await open((dev.httpServer?.address() as AddressInfo).port)
    const browser: [string, string][] = [
      ['Host', 'abc.preview.example'],
      ['Origin', ORIGIN],
    ]
    const page = await get(tunnel, '/', browser)
    expect(page.status).toBe(200)
    expect(await text(page.body)).toContain('/@vite/client')
    expect(await text((await get(tunnel, '/main.js', browser)).body)).toContain('"one"')
    const client = await text((await get(tunnel, '/@vite/client', browser)).body)
    const token = client.match(/wsToken = "([^"]+)"/)?.[1]
    const updates: { type: string; updates?: { path: string }[] }[] = []
    const socket = await tunnel.connect({
      path: `/?token=${token}`,
      headers: browser,
      protocols: ['vite-hmr'],
      onMessage: (message) => {
        updates.push(JSON.parse(String(message)))
      },
      onClose: () => {},
    })
    expect(socket.protocol).toBe('vite-hmr')
    await vi.waitFor(() => expect(updates[0]?.type).toBe('connected'))
    writeFileSync(module, 'export const v = "two"\nimport.meta.hot.accept()\n')
    await vi.waitFor(
      () =>
        expect(updates.at(-1)).toMatchObject({ type: 'update', updates: [{ path: '/main.js' }] }),
      { timeout: 10_000 },
    )
    expect(await text((await get(tunnel, '/main.js?t=1', browser)).body)).toContain('"two"')
    socket.close()
  })
})
