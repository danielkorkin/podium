// @vitest-environment node

import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createHttpServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type ProxyOptions, type UserConfig, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

/**
 * The backend trusts a page at its own full origin only (apps/server/src/request-origin.ts), so
 * the dev server must hand it the Host the browser sent, on every proxied path, HTTP and socket.
 */
let backend: Server
let dev: ViteDevServer
let devPort: number
let root: string
const seen: { url: string; host: string | undefined; origin: string | undefined }[] = []

const record = (req: IncomingMessage) =>
  seen.push({ url: req.url ?? '', host: req.headers.host, origin: req.headers.origin })

beforeAll(async () => {
  backend = createHttpServer((req, res) => {
    record(req)
    res.end('backend')
  })
  backend.on('upgrade', (req, socket) => {
    record(req)
    socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n')
  })
  await new Promise<void>((done) => backend.listen(0, '127.0.0.1', done))
  vi.stubEnv('PODIUM_PORT', String((backend.address() as AddressInfo).port))
  const { default: config } = await import('../vite.config')
  const { server } = (await config({ command: 'serve', mode: 'development' })) as UserConfig
  root = mkdtempSync(join(tmpdir(), 'podium-dev-proxy-'))
  dev = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    server: {
      host: '127.0.0.1',
      port: 0,
      hmr: false,
      watch: null,
      proxy: server?.proxy as Record<string, ProxyOptions>,
    },
  })
  await dev.listen()
  devPort = (dev.httpServer?.address() as AddressInfo).port
})

afterAll(async () => {
  await dev?.close()
  backend?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

it.each([
  '/trpc/settings.viewer',
  '/auth/login',
  '/sync/collections',
  '/live/where?use=client',
])('hands the backend the page’s own Host on %s', async (path) => {
  seen.length = 0
  const page = `http://127.0.0.1:${devPort}`
  const res = await fetch(`${page}${path}`, { method: 'POST', headers: { origin: page } })
  expect(await res.text()).toBe('backend')
  expect(seen).toEqual([{ url: path, host: `127.0.0.1:${devPort}`, origin: page }])
})

it.each(['/client', '/feed'])('hands it over on the %s socket too', async (path) => {
  seen.length = 0
  await new Promise<void>((done) => {
    const socket = new WebSocket(`ws://127.0.0.1:${devPort}${path}`)
    socket.onerror = () => done()
    socket.onclose = () => done()
  })
  expect(seen.map(({ url, host }) => ({ url, host }))).toEqual([
    { url: path, host: `127.0.0.1:${devPort}` },
  ])
})
