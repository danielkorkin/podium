import { describe, expect, it } from 'vitest'
import { previewDomainRefusal, previewLabel, previewOfHost, previewOrigin } from './address'
import { previewResponseHeaders } from './response-headers'

describe("a preview's address", () => {
  it('is 128 random bits, and reads back with or without a slot', () => {
    const labels = new Set(Array.from({ length: 200 }, () => previewLabel.mint()))
    expect(labels.size).toBe(200)
    for (const label of labels) {
      expect(label).toMatch(/^[a-z2-7]{26}$/)
      expect(previewLabel.parse(label)).toEqual({ random: label })
    }
    const [random, slot] = previewLabel.mint('m3').split('-')
    expect(previewLabel.parse(`${random}-${slot}`)).toEqual({ random, slot: 'm3' })
    for (const other of ['', 'app', `${random}-`, `${random}-a-b`, `${random}a`, `x.${random}`])
      expect(previewLabel.parse(other), other).toBeUndefined()
  })

  it('is found in a Host header, at the address it was made for only', () => {
    const label = previewLabel.mint()
    expect(previewOrigin({ kind: 'localhost', port: 4000 }, label)).toBe(
      `http://${label}.localhost:4000`,
    )
    expect(previewOfHost(`${label}.localhost:4000`, undefined)).toEqual({
      label,
      kind: 'localhost',
    })
    expect(
      previewOfHost(`${label.toUpperCase()}.Previews.Example.net`, 'previews.example.net'),
    ).toEqual({ label, kind: 'domain' })
    for (const host of [
      null,
      'localhost:4000',
      `${label}.previews.example.net`,
      `${label}.localhost.example.net`,
      `x.${label}.localhost`,
    ])
      expect(previewOfHost(host, undefined), String(host)).toBeUndefined()
  })

  it("may not be on Podium's own site", () => {
    const refused = (domain: string, ...at: (string | undefined)[]) =>
      previewDomainRefusal(domain, at) !== undefined
    expect(refused('previews.example.com', 'https://podium.example.com')).toBe(true)
    expect(refused('example.com', 'https://example.com')).toBe(true)
    expect(refused('previews.example.net', undefined, 'https://app.example.net:8443')).toBe(true)
    expect(refused('previews.example.net', 'https://podium.example.com', undefined)).toBe(false)
    expect(refused('previews.example.net', 'http://127.0.0.1:18787')).toBe(false)
  })
})

describe("the app's answer", () => {
  const page = {
    origin: 'http://abc.localhost:4000',
    port: 5173,
    frameAncestors: ['http://localhost:18787'],
  }
  const read = (...headers: [string, string][]) =>
    previewResponseHeaders(headers, page).slice(0, -2)

  it('sends the browser back to the preview and nowhere new', () => {
    const at = (location: string) => read(['location', location])[0]?.[1]
    expect(at('http://localhost:5173/login?next=%2Fa#x')).toBe(
      'http://abc.localhost:4000/login?next=%2Fa#x',
    )
    expect(at('http://127.0.0.1:5173')).toBe('http://abc.localhost:4000/')
    expect(at('http://[::1]:5173/a')).toBe('http://abc.localhost:4000/a')
    expect(at('//localhost:5173/a')).toBe('http://abc.localhost:4000/a')
    for (const same of ['/a', 'a?b', '../c', 'http://localhost:3001/', 'https://example.com:5173/'])
      expect(at(same)).toBe(same)
    expect(read(['refresh', '3;url=http://localhost:5173/a'])).toEqual([
      ['refresh', '3;url=http://abc.localhost:4000/a'],
    ])
  })

  it('keeps each cookie to the preview that set it', () => {
    expect(
      read(
        ['set-cookie', 'a=1; Domain=localhost; Path=/; HttpOnly'],
        ['Set-Cookie', 'other=x;domain=.localhost'],
        ['set-cookie', 'domain=mine; Path=/'],
      ),
    ).toEqual([
      ['set-cookie', 'a=1; Path=/; HttpOnly'],
      ['Set-Cookie', 'other=x'],
      ['set-cookie', 'domain=mine; Path=/'],
    ])
  })

  it('sets no cookie of Podium’s, however it is spelled', () => {
    for (const value of [
      'podium.session_token=x',
      '__Secure-podium.session_token=x; Path=/',
      '__Host-Http-podium.session_token=x; HttpOnly; Secure; Path=/',
      '__HOST-HTTP-PODIUM.SESSION_TOKEN=x',
      '__Host-Http-podium-preview=x',
      'podium_session=x',
      '=__Host-Http-podium.session_token=x',
      '\t__Host-Http-podium.session_token=x',
      'a=1, __Host-Http-podium.session_token=x; HttpOnly',
      'a="1; __Host-Http-podium.session_token=x"',
    ])
      expect(read(['set-cookie', value]), value).toEqual([])
    expect(read(['set-cookie', 'theme=podiums; Path=/podium'])).toHaveLength(1)
  })

  it('may be framed by Podium and by itself, whatever the app said', () => {
    const headers = previewResponseHeaders(
      [
        ['x-frame-options', 'DENY'],
        ['content-security-policy', "default-src 'self'; frame-ancestors 'none'; img-src *"],
        ['content-security-policy', "frame-ancestors 'none'"],
        ['strict-transport-security', 'max-age=1'],
        ['clear-site-data', '"*"'],
        ['referrer-policy', 'unsafe-url'],
        ['connection', 'keep-alive, x-gone'],
        ['x-gone', '1'],
        ['etag', 'w'],
      ],
      page,
    )
    expect(headers).toEqual([
      ['content-security-policy', "default-src 'self'; img-src *"],
      ['etag', 'w'],
      ['content-security-policy', "frame-ancestors 'self' http://localhost:18787"],
      ['referrer-policy', 'same-origin'],
    ])
  })
})
