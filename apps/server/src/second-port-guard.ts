/**
 * PODIUM'S OWN PORT ONCE PREVIEWS HAD A SECOND ONE ON THE SAME HOST (POD-24), also after it was
 * turned off: a page of an app left open goes on in its browser.
 *
 * A previewed app is then SAME-SITE with Podium: the browser sends Podium's sign-in with the app's
 * requests to Podium, and lets the app's scripts add cookies for the host. So every HTTPS request
 * passes here first, before any plugin, route or socket. A LIST OF WHO MAY, never of who may not:
 * in Chromium a request the app sends through a redirect on another site says `cross-site` and
 * still carries the sign-in (tested).
 *
 * - An `Origin` the origin policy allows, or no `Origin` and `Sec-Fetch-Site: same-origin | none`:
 *   Podium's own pages, and what the person typed.
 * - A window opened on Podium from elsewhere, a link: let in WITHOUT its sign-in. The page then
 *   signs in with its own requests.
 * - Neither header: no browser, or one too old to say. Only a token counts, never a cookie. Where a
 *   person would see it, a page or a sign-in, an old browser is told that it is too old.
 * - Everything else is refused.
 *
 * COOKIES THAT SHUT A PERSON OUT. An app can fill the host's cookies until every request is too
 * big, or (in WebKit) add a second cookie under the sign-in's name; signing in again would not
 * help. Both answer with `Clear-Site-Data: "cookies"`, which costs one sign-in. It also clears the
 * cookies of other programs on the host name.
 *
 * Plain HTTP is not judged here: it is this computer's own address, another host name.
 */
import { BROWSER_TOO_OLD, HTTP_ONLY_DEVICE_SIGN_IN_COOKIE } from '@podium/protocol'
import type { OriginPolicy } from './request-origin'
import { isSecureRequest } from './request-scheme'

/**
 * The most a request's headers may hold in this process then. Beyond it the runtime answers 431
 * by itself, which clears nothing. Chromium keeps 180 cookies of 4 kB for a host, about 740 kB.
 */
export const SECOND_PORT_MAX_HEADER_BYTES = 1024 * 1024
/** Podium's own cookies stay far below; the rest of a request fits the ordinary 16 kB with it. */
const MAX_COOKIE_BYTES = 12 * 1024

/** Says that the clearing answer came from Podium: `podium setup` looks for it. */
export const COOKIES_CLEARED_HEADER = 'podium-cookies-cleared'

const isPage = (headers: Headers): boolean => headers.get('sec-fetch-mode') === 'navigate'

const clearCookies = (headers: Headers): Response =>
  new Response(
    isPage(headers)
      ? '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0"><title>Podium</title><p>Podium cleared the cookies of this address. Sign in again.</p>'
      : JSON.stringify({ error: 'cookies_cleared' }),
    {
      status: 431,
      headers: {
        'clear-site-data': '"cookies"',
        'cache-control': 'no-store',
        'content-type': isPage(headers) ? 'text/html; charset=utf-8' : 'application/json',
        [COOKIES_CLEARED_HEADER]: '1',
      },
    },
  )

/** An old browser that opens Podium, or signs in from a page it still had. */
function tooOld(request: Request, namesPage: boolean): Response | undefined {
  const { headers } = request
  if (headers.has('sec-fetch-site') || headers.has('authorization')) return undefined
  if (namesPage)
    return request.method === 'POST' &&
      headers.get('origin')?.startsWith('https://') &&
      new URL(request.url).pathname === '/auth/login'
      ? Response.json(BROWSER_TOO_OLD, { status: 403 })
      : undefined
  if (request.method !== 'GET' || !headers.get('accept')?.includes('text/html')) return undefined
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Podium</title><p>${BROWSER_TOO_OLD.message}</p>`,
    {
      status: 403,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    },
  )
}

function signInCookies(header: string): number {
  return header
    .split(';')
    .filter((part) => part.split('=', 1)[0]?.trim() === HTTP_ONLY_DEVICE_SIGN_IN_COOKIE).length
}

export function createSecondPortGuard(deps: {
  readonly originPolicy: OriginPolicy
  readonly trustedProxyHops: number
}): (request: Request) => Response | undefined {
  return (request) => {
    const { headers } = request
    const proto = headers.get('x-forwarded-proto') ?? undefined
    if (!isSecureRequest(request.url, proto, deps.trustedProxyHops)) return undefined

    const cookie = headers.get('cookie') ?? ''
    if (cookie.length > MAX_COOKIE_BYTES || signInCookies(cookie) > 1) return clearCookies(headers)

    const verdict = deps.originPolicy(request)
    if (verdict === 'allowed') return tooOld(request, true)
    const site = headers.get('sec-fetch-site')
    if (verdict === 'no-origin') {
      if (site === 'same-origin' || site === 'none') return undefined
      if (site === null) {
        headers.delete('cookie')
        return tooOld(request, false)
      }
      if (
        request.method === 'GET' &&
        isPage(headers) &&
        headers.get('sec-fetch-dest') === 'document'
      ) {
        headers.delete('cookie')
        headers.delete('authorization')
        return undefined
      }
    }
    return Response.json({ error: 'Origin refused' }, { status: 403 })
  }
}
