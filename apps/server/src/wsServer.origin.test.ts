import { firstAdminMemberId } from '@podium/model'
import { CAP_SYNC_HTTP_V1, CLIENT_WIRE_VERSION } from '@podium/protocol'
import { afterEach, describe, expect, test } from 'vitest'
import { WebSocket } from 'ws'
import {
  attachWebSockets,
  type NativeServer,
  serveNative,
  type WsHandle,
  type WsTransportDeps,
} from './live/gateway/ws-server'
import { SessionRegistry } from './live/relay'
import { createOriginPolicy } from './request-origin'
import type { SessionStore } from './store'
import { liveDial } from './test-support/live-dial'
import { openTestStore } from './test-support/open-test-store'
import { bindToRegistry, registryHosts } from './test-support/ws-binding'

/**
 * THE GUARD, WIRED (POD-391).
 *
 * `request-origin.test.ts` tests the policy; this tests that the upgrade handler asks it, on
 * both socket planes. A test server binds loopback, so most cases forge the `Host` header to a
 * real network name: the connection still lands on our server, which reads the name it was given.
 */
describe('the CSWSH guard on the real upgrade path', () => {
  let server: Pick<NativeServer<never>, 'port' | 'stop'> | undefined
  let handle: WsHandle | undefined
  let store: SessionStore | undefined
  let registry: SessionRegistry | undefined

  afterEach(async () => {
    await handle?.close()
    void server?.stop(true)
    await registry?.dispose()
    await store?.close()
    server = handle = store = registry = undefined
  })

  async function start(deps: WsTransportDeps = {}): Promise<string> {
    store = await openTestStore(':memory:')
    registry = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
    handle = attachWebSockets(
      registryHosts(registry),
      {
        bindWorkspace: bindToRegistry(registry),
        userForClient: () => firstAdminMemberId(),
        roleForClient: () => 'admin',
      },
      deps,
    )
    server = serveNative({
      port: 0,
      hostname: '127.0.0.1',
      websocket: handle.websocket,
      async fetch(request, nativeServer) {
        const result = await handle?.handleRequest(request, nativeServer)
        return result === null ? new Response('not found', { status: 404 }) : result
      },
    })
    return `ws://127.0.0.1:${server.port}`
  }

  /** Resolve 'open' or 'rejected', with `Host` forged to a real network name. */
  function attempt(
    url: string,
    origin?: string,
    headers: Record<string, string> = { host: 'podium.example.com' },
  ): Promise<'open' | 'rejected'> {
    return new Promise((resolve) => {
      const endpoint = new URL(url)
      if (endpoint.pathname === '/client') {
        // Satisfy the current wire preflight so the Origin guard decides admission.
        endpoint.searchParams.set('v', String(CLIENT_WIRE_VERSION))
        endpoint.searchParams.set('cap', CAP_SYNC_HTTP_V1)
      }
      const ws = new WebSocket(liveDial(endpoint), {
        headers: { ...headers, ...(origin ? { origin } : {}) },
      })
      ws.on('open', () => {
        ws.close()
        resolve('open')
      })
      ws.on('error', () => resolve('rejected'))
      ws.on('unexpected-response', () => resolve('rejected'))
    })
  }

  test('a foreign browser Origin is refused at the /client upgrade', async () => {
    const base = await start()
    expect(await attempt(`${base}/client`, 'https://evil.example')).toBe('rejected')
  })

  test('a foreign browser Origin is refused at the /daemon upgrade too', async () => {
    // The guard sits above the path split and both peer planes are behind it. A
    // fix applied to one branch only would leave the other plane hijackable.
    const base = await start()
    expect(await attempt(`${base}/daemon`, 'https://evil.example')).toBe('rejected')
  })

  test('the same-origin browser is still admitted (the guard is not a blanket refusal)', async () => {
    // Without this, "rejected" above is satisfied by a server that refuses every
    // upgrade — the refusal has to be attributable to the Origin, not to the
    // forged Host or to the harness.
    const base = await start()
    expect(await attempt(`${base}/client`, 'http://podium.example.com')).toBe('open')
  })

  test('a native peer sending no Origin is still admitted', async () => {
    // The daemon and every non-browser client send no Origin. If the guard reaped
    // those, the fleet would be unreachable on any directly-exposed deployment.
    const base = await start()
    expect(await attempt(`${base}/daemon`)).toBe('open')
  })

  test('an allow-listed app host is admitted, and a foreign origin is still refused', async () => {
    // The split-hosting case on the real upgrade path: the page is app.<site>,
    // the socket lands on api.<site>, and the forged Host above is what makes
    // this the DIRECT-exposure shape the guard actually enforces on.
    const refusals: string[] = []
    const base = await start({
      originPolicy: createOriginPolicy({
        allowed: new Set(['https://app.podium.example.com']),
      }),
      onOriginRefused: (info) => refusals.push(`${info.reason}:${info.origin}`),
    })
    expect(await attempt(`${base}/client`, 'https://app.podium.example.com')).toBe('open')
    expect(refusals).toEqual([])
    expect(await attempt(`${base}/client`, 'https://evil.example')).toBe('rejected')
    expect(refusals).toEqual(['not-allowed:https://evil.example'])
  })

  test.each([
    'http://localhost:3999',
    'http://127.0.0.1:3999',
    'https://evil.example',
  ])('a server reached on loopback refuses a page at %s, and says so', async (origin) => {
    const refusals: string[] = []
    const base = await start({ onOriginRefused: (info) => refusals.push(`${info.origin}`) })
    expect(await attempt(`${base}/client`, origin, {})).toBe('rejected')
    expect(await attempt(`${base}/daemon`, origin, {})).toBe('rejected')
    expect(refusals).toEqual([origin, origin])
  })

  test('a server reached on loopback admits its own page and the desktop shell', async () => {
    const base = await start()
    expect(await attempt(`${base}/client`, base.replace('ws:', 'http:'), {})).toBe('open')
    expect(await attempt(`${base}/client`, 'tauri://localhost', {})).toBe('open')
  })

  test('behind a TLS proxy, the page at the public address is admitted', async () => {
    const base = await start({
      originPolicy: createOriginPolicy({
        trustedProxyHops: 1,
        publicUrl: () => 'https://podium.example.com:8443',
      }),
    })
    // The proxy passed on Host and said https.
    const forwarded = { host: 'box.example', 'x-forwarded-proto': 'https' }
    expect(await attempt(`${base}/client`, 'https://box.example', forwarded)).toBe('open')
    // The proxy rewrote Host and says nothing: the public URL decides.
    expect(await attempt(`${base}/client`, 'https://podium.example.com:8443', {})).toBe('open')
    expect(await attempt(`${base}/client`, 'https://podium.example.com', {})).toBe('rejected')
  })
})
