import { Hono } from 'hono'
import { describe, expect, test } from 'vitest'
import { podiumCors } from './http-cors'
import { createOriginPolicy } from './request-origin'

describe('podiumCors', () => {
  const app = new Hono()
  app.use('/trpc/*', podiumCors())
  app.post('/trpc/setup.complete', (c) => c.json({ ok: true }))

  const call = (method: string, headers: Record<string, string>) =>
    app.request('http://127.0.0.1:60961/trpc/setup.complete?batch=1', {
      method,
      headers: { host: '127.0.0.1:60961', ...headers },
      ...(method === 'POST' ? { body: '{}' } : {}),
    })

  test('a credentialed desktop call gets a reflected origin, never the wildcard', async () => {
    // The regression this exists for: `Access-Control-Allow-Origin: *` fails the
    // CORS check for a `credentials: 'include'` fetch, which is every tRPC call
    // the web client makes — WKWebView surfaces that as "Load failed".
    const res = await call('POST', { origin: 'tauri://localhost', 'content-type': 'text/plain' })
    expect(res.headers.get('access-control-allow-origin')).toBe('tauri://localhost')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
  })

  test('the preflight for that call is answered', async () => {
    const res = await call('OPTIONS', {
      origin: 'tauri://localhost',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type',
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('tauri://localhost')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
    expect(res.headers.get('access-control-allow-headers')).toContain('content-type')
  })

  test.each([
    'https://evil.example',
    'http://127.0.0.1:3999',
    'http://localhost:60961',
  ])('a page at %s gets no allowance at all', async (origin) => {
    for (const method of ['POST', 'OPTIONS']) {
      const res = await call(method, { origin, 'access-control-request-method': 'POST' })
      expect(res.headers.get('access-control-allow-origin'), method).toBeNull()
    }
  })

  test('the response varies on Origin so a cache cannot cross-serve it', async () => {
    const res = await call('POST', { origin: 'tauri://localhost', 'content-type': 'text/plain' })
    expect(res.headers.get('vary')).toContain('Origin')
  })
})

describe('podiumCors with an allowed origin', () => {
  const refusals: string[] = []
  const app = new Hono()
  app.use(
    '/trpc/*',
    podiumCors({
      policy: createOriginPolicy({ allowed: new Set(['https://app.meetpodium.com']) }),
      onRefused: (info) => refusals.push(`${info.reason}:${info.origin}`),
    }),
  )
  app.post('/trpc/issues.list', (c) => c.json({ ok: true }))

  const call = (origin: string) =>
    app.request('http://api.meetpodium.com/trpc/issues.list', {
      method: 'POST',
      headers: {
        host: 'api.meetpodium.com',
        origin,
        'content-type': 'application/json',
      },
      body: '{}',
    })

  test('the app host gets a reflected origin and credentials', async () => {
    const res = await call('https://app.meetpodium.com')
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.meetpodium.com')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
  })

  test('an unknown origin is refused, and the refusal is reported with its reason', async () => {
    const res = await call('https://evil.example')
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(refusals).toEqual(['not-allowed:https://evil.example'])
  })

  test('a caller with no Origin is not a misconfiguration and is not reported', async () => {
    refusals.length = 0
    const res = await app.request('http://api.meetpodium.com/trpc/issues.list', {
      method: 'POST',
      headers: { host: 'api.meetpodium.com', 'content-type': 'application/json' },
      body: '{}',
    })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    expect(refusals).toEqual([])
  })
})

describe('hosted HTTP origins', () => {
  const allowed = new Set(['https://app.example'])
  const localOrigins = [
    'http://localhost:5173',
    'https://localhost:9',
    'http://127.0.0.1:5173',
    'http://[::1]:5173',
    'tauri://localhost',
    'http://tauri.localhost',
  ]

  test.each([
    'POST',
    'OPTIONS',
  ])('%s does not reflect loopback or Tauri origins', async (method) => {
    const refusals: string[] = []
    const app = new Hono()
    app.use(
      '/trpc/*',
      podiumCors({
        policy: createOriginPolicy({ mode: 'hosted', allowed }),
        onRefused: ({ origin }) => refusals.push(origin ?? ''),
      }),
    )
    app.post('/trpc/x', (c) => c.json({ ok: true }))
    for (const origin of localOrigins) {
      const res = await app.request('https://api.example/trpc/x', {
        method,
        headers: {
          host: 'api.example',
          origin,
          'access-control-request-method': 'POST',
        },
      })
      expect(res.headers.get('access-control-allow-origin'), origin).toBeNull()
    }
    expect(refusals).toEqual(localOrigins)
  })

  test.each([
    'POST',
    'OPTIONS',
  ])('%s reflects the configured app with credentials', async (method) => {
    const app = new Hono()
    app.use('/trpc/*', podiumCors({ policy: createOriginPolicy({ mode: 'hosted', allowed }) }))
    app.post('/trpc/x', (c) => c.json({ ok: true }))
    const res = await app.request('https://api.example/trpc/x', {
      method,
      headers: {
        host: 'api.example',
        origin: 'https://app.example',
        'access-control-request-method': 'POST',
      },
    })
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example')
    expect(res.headers.get('access-control-allow-credentials')).toBe('true')
  })
})
