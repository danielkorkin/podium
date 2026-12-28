import { describe, expect, it } from 'vitest'
import { createOriginPolicy } from './request-origin'
import { createSecondPortGuard } from './second-port-guard'

const SIGN_IN = '__Host-Http-podium.session_token'
const guard = createSecondPortGuard({
  originPolicy: createOriginPolicy({
    trustedProxyHops: 1,
    publicUrl: () => 'https://podium.example',
  }),
  trustedProxyHops: 1,
})

/** What Podium does with a request, and which credentials are left on it. */
function ask(headers: Record<string, string>, method = 'GET') {
  const request = new Request('http://podium.example/files/asset', {
    method,
    headers: {
      'x-forwarded-proto': 'https',
      cookie: `${SIGN_IN}=s`,
      authorization: 'Bearer t',
      ...headers,
    },
  })
  const refused = guard(request)
  return refused
    ? refused.status
    : [
        ...(request.headers.has('cookie') ? ['cookie'] : []),
        ...(request.headers.has('authorization') ? ['token'] : []),
      ].join('+')
}
const site = (value: string, mode = 'no-cors', dest = 'image') => ({
  'sec-fetch-site': value,
  'sec-fetch-mode': mode,
  'sec-fetch-dest': dest,
})

describe('who reaches Podium while previews have a second port', () => {
  it("is Podium's own pages, and what the person typed", () => {
    expect(ask(site('same-origin'))).toBe('cookie+token')
    expect(ask(site('none', 'navigate', 'document'))).toBe('cookie+token')
    expect(ask({ origin: 'https://podium.example' }, 'POST')).toBe('cookie+token')
    // A WebSocket of Chromium names its page and nothing else.
    expect(ask({ origin: 'https://podium.example', upgrade: 'websocket' })).toBe('cookie+token')
    expect(ask({ origin: 'tauri://localhost', ...site('cross-site', 'cors', 'empty') })).toBe(
      'cookie+token',
    )
  })

  it.each([
    'https://podium.example:8443',
    'https://other.example',
    'http://podium.example',
    'null',
    'garbage',
  ])('is not a page at %s, whatever its request says of itself', (origin) => {
    expect(ask({ origin }, 'POST')).toBe(403)
    expect(ask({ origin, upgrade: 'websocket' })).toBe(403)
    for (const claimed of ['same-origin', 'none', 'same-site'])
      expect(ask({ origin, ...site(claimed) })).toBe(403)
    expect(ask({ origin, ...site('same-site', 'navigate', 'document') }, 'POST')).toBe(403)
  })

  // `cross-site` with the sign-in: Chromium, through a redirect on another site.
  it.each([
    'same-site',
    'cross-site',
    'something-new',
  ])('is not a request that says %s and names no page', (value) => {
    expect(ask(site(value))).toBe(403)
    expect(ask(site(value, 'navigate', 'iframe'))).toBe(403)
    expect(ask(site(value, 'navigate', 'object'))).toBe(403)
    expect(ask(site(value, 'navigate', 'document'), 'POST')).toBe(403)
    expect(ask(site(value, 'no-cors', 'document'))).toBe(403)
    // A link to Podium opens it, signed in by nobody.
    expect(ask(site(value, 'navigate', 'document'))).toBe('')
  })

  it('is a program with a token; a cookie alone says nothing without the headers', () => {
    expect(ask({})).toBe('token')
    expect(ask({ upgrade: 'websocket' })).toBe('token')
  })
})

describe('cookies that would shut the person out', () => {
  it('are cleared: too many, or two under the name of the sign-in', () => {
    for (const cookie of [
      `${SIGN_IN}=s; big=${'x'.repeat(12 * 1024)}`,
      `${SIGN_IN}=s; q="x; ${SIGN_IN}=planted; z="`,
    ])
      for (const headers of [site('same-origin'), site('same-site'), {}]) {
        const answer = guard(
          new Request('http://podium.example/', {
            headers: { 'x-forwarded-proto': 'https', cookie, ...headers },
          }),
        )
        expect(answer?.status).toBe(431)
        expect(answer?.headers.get('clear-site-data')).toBe('"cookies"')
      }
  })

  it('are not the ordinary ones', () => {
    expect(
      ask({
        ...site('same-origin'),
        cookie: `${SIGN_IN}=s; __Secure-podium.session_token=a; other=${'x'.repeat(4000)}`,
      }),
    ).toBe('cookie+token')
  })
})

it('does not judge plain HTTP, which is this computer’s own address', () => {
  const request = new Request('http://127.0.0.1:18787/', { headers: { cookie: 'a=1' } })
  expect(guard(request)).toBeUndefined()
  expect(request.headers.get('cookie')).toBe('a=1')
})
