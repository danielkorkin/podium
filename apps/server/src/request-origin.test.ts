import { describe, expect, test } from 'vitest'
import { relayedOriginPolicy, relayOriginHeader } from './gateway/relay-facts'
import { createOriginPolicy, isForeignOrigin, type OriginRules } from './request-origin'

/** The verdict on a page at `origin` whose request reached this process at `url`. */
const verdict = (
  origin: string | undefined,
  url: string,
  rules: OriginRules = {},
  headers: Record<string, string> = {},
) =>
  createOriginPolicy(rules)(
    new Request(url, { headers: { ...headers, ...(origin === undefined ? {} : { origin }) } }),
  )

describe('this server’s own origin', () => {
  test('is the scheme, host and port the request was addressed to', () => {
    expect(verdict('http://127.0.0.1:18787', 'http://127.0.0.1:18787/trpc')).toBe('allowed')
    expect(verdict('http://box.lan:18787', 'http://box.lan:18787/trpc')).toBe('allowed')
    expect(verdict('https://box.lan', 'https://box.lan:443/trpc')).toBe('allowed')
    expect(verdict('http://[::1]:18787', 'http://[::1]:18787/trpc')).toBe('allowed')
  })

  test.each([
    ['another loopback port', 'http://127.0.0.1:3999'],
    ['another loopback name', 'http://localhost:18787'],
    ['a dev server’s usual port', 'http://localhost:5173'],
    ['Podium’s own dev port, by number', 'http://localhost:55556'],
    ['another scheme', 'https://127.0.0.1:18787'],
    ['the default port', 'http://127.0.0.1'],
    ['another site', 'https://evil.example'],
    ['an opaque page', 'file://'],
  ])('is not %s', (_name, origin) => {
    for (const mode of ['self-hosted', 'hosted'] as const) {
      expect(verdict(origin, 'http://127.0.0.1:18787/trpc', { mode })).toBe('not-allowed')
    }
  })

  test('is not another port of the same network host', () => {
    expect(verdict('http://box.lan:3999', 'http://box.lan:18787/trpc')).toBe('not-allowed')
  })
})

describe('behind a reverse proxy that ends TLS', () => {
  const behind = { trustedProxyHops: 1 }

  test('the trusted hop’s scheme makes the public origin this server’s own', () => {
    // Caddy, Tailscale Serve: Host passed on, with the port the browser used.
    const https = { 'x-forwarded-proto': 'https' }
    expect(verdict('https://box.ts.net', 'http://box.ts.net/trpc', behind, https)).toBe('allowed')
    expect(verdict('https://box.ts.net:8443', 'http://box.ts.net:8443/', behind, https)).toBe(
      'allowed',
    )
    expect(verdict('https://box.ts.net:3999', 'http://box.ts.net/', behind, https)).toBe(
      'not-allowed',
    )
    // The scheme of a hop nobody declared trusted is not believed.
    expect(verdict('https://box.ts.net', 'http://box.ts.net/', {}, https)).toBe('not-allowed')
  })

  test('a rewritten Host is recovered from the trusted X-Forwarded-Host', () => {
    const headers = { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'podium.example:8443' }
    const url = 'http://127.0.0.1:18787/trpc'
    expect(verdict('https://podium.example:8443', url, behind, headers)).toBe('allowed')
    expect(verdict('https://podium.example', url, behind, headers)).toBe('not-allowed')
    expect(verdict('https://podium.example:8443', url, {}, headers)).toBe('not-allowed')
    // The entry the trusted hop wrote, not one the client put before it.
    const spoofed = { ...headers, 'x-forwarded-host': 'evil.example, podium.example:8443' }
    expect(verdict('https://evil.example', url, behind, spoofed)).toBe('not-allowed')
    expect(verdict('https://podium.example:8443', url, behind, spoofed)).toBe('allowed')
  })

  test('the public URL is this server’s own, whatever the proxy forwards', () => {
    const rules = { publicUrl: () => 'https://podium.example:8443/' }
    const url = 'http://podium.example/trpc'
    expect(verdict('https://podium.example:8443', url, rules)).toBe('allowed')
    expect(verdict('https://podium.example:3999', url, rules)).toBe('not-allowed')
    expect(verdict('http://podium.example:8443', url, rules)).toBe('not-allowed')
  })

  test('a changed public URL takes effect on the next request', () => {
    let address: string | undefined
    const policy = createOriginPolicy({ publicUrl: () => address })
    const request = new Request('http://127.0.0.1:18787/', {
      headers: { origin: 'https://new.trycloudflare.com' },
    })
    expect(policy(request)).toBe('not-allowed')
    address = 'https://new.trycloudflare.com'
    expect(policy(request)).toBe('allowed')
  })
})

describe('the desktop shell and the named origins', () => {
  test('the shell’s bundled page is trusted by a self-hosted server only', () => {
    const url = 'http://127.0.0.1:60961/trpc'
    expect(verdict('tauri://localhost', url)).toBe('allowed')
    expect(verdict('tauri://elsewhere', url)).toBe('not-allowed')
    expect(verdict('tauri://localhost', url, { mode: 'hosted' })).toBe('not-allowed')
    // Windows' form is an ordinary web address, which any program on port 80 can answer.
    expect(verdict('http://tauri.localhost', url)).toBe('not-allowed')
  })

  test('split hosting: exactly the named origin, in both modes', () => {
    const url = 'https://api.example/trpc'
    for (const mode of ['self-hosted', 'hosted'] as const) {
      const rules = { mode, allowed: new Set(['https://app.example']) }
      expect(verdict('https://app.example', url, rules)).toBe('allowed')
      expect(verdict('https://api.example', url, rules)).toBe('allowed')
      for (const near of ['http://app.example', 'https://app.example:8443', 'https://x.example']) {
        expect(verdict(near, url, rules), near).toBe('not-allowed')
      }
    }
  })

  test('a local dev server is trusted when the operator names it', () => {
    const rules = { allowed: new Set(['http://localhost:5173']) }
    expect(verdict('http://localhost:5173', 'http://localhost:18787/', rules)).toBe('allowed')
    expect(verdict('http://localhost:5174', 'http://localhost:18787/', rules)).toBe('not-allowed')
  })
})

describe('callers that are not a page', () => {
  test('no Origin (CLI, daemon, native HTTP) is not foreign; an unreadable one is', () => {
    const url = 'http://127.0.0.1:18787/trpc'
    expect(verdict(undefined, url)).toBe('no-origin')
    expect(verdict('null', url)).toBe('parse')
    const policy = createOriginPolicy()
    expect(isForeignOrigin(policy, new Request(url))).toBe(false)
    expect(isForeignOrigin(policy, new Request(url, { headers: { origin: 'null' } }))).toBe(true)
  })

  test('the phone app’s sockets send the server’s own address as their Origin', () => {
    // React Native derives it from the socket URL (WebSocketModule.getDefaultOrigin).
    const https = { 'x-forwarded-proto': 'https' }
    const behind = { trustedProxyHops: 1 }
    expect(verdict('http://192.168.1.5:18787', 'http://192.168.1.5:18787/client')).toBe('allowed')
    expect(verdict('https://box.ts.net', 'http://box.ts.net/client', behind, https)).toBe('allowed')
  })
})

describe('a private child takes its parent’s verdict', () => {
  const judge = createOriginPolicy({ publicUrl: () => 'https://podium.example' })
  const relayed = (origin: string | undefined) => {
    const headers: Record<string, string> = origin === undefined ? {} : { origin }
    const received = new Request('http://127.0.0.1:18787/client', { headers })
    return relayedOriginPolicy(
      new Request('http://127.0.0.1:18787/client', {
        headers: { ...headers, ...relayOriginHeader(judge, received) },
      }),
    )
  }

  test('allowed, refused and absent origins survive the relay', () => {
    // The child could not work the first one out: the public URL is the parent's to read.
    expect(relayed('https://podium.example')).toBe('allowed')
    expect(relayed('http://localhost:3999')).toBe('not-allowed')
    expect(relayed('null')).toBe('parse')
    expect(relayed(undefined)).toBe('no-origin')
  })

  test('a request without a verdict is refused', () => {
    const request = new Request('http://127.0.0.1:18787/client', {
      headers: { origin: 'http://127.0.0.1:18787' },
    })
    expect(relayedOriginPolicy(request)).toBe('not-allowed')
  })
})
