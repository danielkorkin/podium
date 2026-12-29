/**
 * LIVE PREVIEWS ON A SECOND HTTPS PORT OF PODIUM'S OWN HOST (POD-24), for a server without a
 * preview domain. Every preview has the SAME address there, so a cookie says which one a browser
 * sees.
 *
 * - A ONE-USE CODE, 128 random bits, is in the address Podium's page opens, behind `#`: no proxy
 *   log and no `Referer` gets it. The page at `/__podium/open` trades it for the grant.
 * - THE GRANT is 128 random bits in an `HttpOnly` cookie. It ends with its preview.
 * - ONE APP AT A TIME PER BROWSER: another app ends the last one, and `Clear-Site-Data` takes what
 *   that stored. Never the cookies: they are the host's, Podium's sign-in among them. A PAGE OF THE
 *   LAST APP THAT STAYS OPEN has the origin and the grant of the next one, so it can read and use
 *   that. Nothing the server sees tells the two apart; the person is told to close it.
 * - NO SERVICE WORKERS: one would answer for the next app too, and for the pages here.
 *
 * WHAT THE APP MAY NOT TOUCH is Podium's sign-in on the same host. The guard on Podium's port
 * (`second-port-guard.ts`) and the sign-in's name (`HTTP_ONLY_DEVICE_SIGN_IN_COOKIE`) see to it. A
 * browser where a script can set a cookie of that name (WebKit, tested) breaks the second. THE TRY
 * on the page here finds such a browser, before any app runs in it. No result is a no. One that
 * says it is WebKit counts as one whatever the try says.
 */
import { randomBytes } from 'node:crypto'
import { BROWSER_TOO_OLD, isWebKitAgent } from '@podium/protocol'
import type { LivePreview } from './live-previews'
import { TOO_MANY_PEOPLE } from './script-cookies-rule'

export const GRANT_COOKIE = '__Host-Http-podium-preview'
const TRY_COOKIE = '__Host-Http-podium-try'
/** A name every browser lets a script set: without it the try has no result. */
const CONTROL_COOKIE = '__Host-podium-try'

/** How long Podium's page may take to open the address it was given. */
const CODE_MS = 60_000
const MAX_ENTER_BYTES = 1024
export const SECOND_PORT_PATHS = '/__podium/'

const secret = (): string => randomBytes(16).toString('base64url')

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Preview</title><style>:root{color-scheme:light dark;font:15px/1.5 system-ui,sans-serif}body{max-width:34rem;margin:18vh auto 0;padding:0 1.5rem}</style><p id="say" role="status">Opening the app…</p><script>
(async () => {
  const code = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  const set = async (name) => {
    document.cookie = name + '=1; Path=/; Secure; SameSite=Lax'
    // The other way a script has.
    try { await cookieStore.set({ name, value: '1', path: '/', sameSite: 'lax' }) } catch {}
    return document.cookie.split('; ').includes(name + '=1')
  }
  // The server deletes them too, but WebKit goes on showing scripts a cookie deleted as HttpOnly.
  const forget = (name) => { document.cookie = name + '=; Max-Age=0; Path=/; Secure; SameSite=Lax' }
  let text = 'The preview could not be opened. Open it again from Podium.'
  try {
    const answer = await fetch('/__podium/enter', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, control: await set('${CONTROL_COOKIE}'), planted: await set('${TRY_COOKIE}') }),
    })
    forget('${CONTROL_COOKIE}')
    forget('${TRY_COOKIE}')
    if (answer.ok) return location.replace('/')
    text = await answer.text()
  } catch {}
  document.getElementById('say').textContent = text
})()
</script></html>`

const say = (status: number, text: string): Response =>
  new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })

const LAST_APP =
  'Another preview was opened in this browser. It shows one at a time here. If a page of this app is still open in another tab or window, close it: it can read and use the other app.'
const ENDED = 'This preview has ended. Open it again from Podium.'

function cookiesNamed(request: Request, name: string): string[] {
  return (request.headers.get('cookie') ?? '').split(';').flatMap((part) => {
    const at = part.indexOf('=')
    return at > 0 && part.slice(0, at).trim() === name ? [part.slice(at + 1).trim()] : []
  })
}

interface Code {
  readonly preview: LivePreview
  readonly until: number
  used: boolean
}

export class SecondPort {
  private readonly codes = new Map<string, Code>()
  private readonly grants = new Map<string, LivePreview>()
  private readonly host: string

  /** `origin`: `https://<Podium's host>:<port>`. `now`: the clock, for tests. */
  constructor(
    readonly origin: string,
    private readonly now: () => number = Date.now,
  ) {
    this.host = new URL(origin).hostname
  }

  /** The address Podium's page opens for this preview, once. */
  address(preview: LivePreview): string {
    const code = secret()
    this.codes.set(code, { preview, until: this.now() + CODE_MS, used: false })
    this.forgetWith(preview, this.codes, code)
    return `${this.origin}${SECOND_PORT_PATHS}open#${code}`
  }

  /** Whether a request came to this port. A proxy may leave the port out of `Host`. */
  owns(host: string | null): boolean {
    const url = host === null ? null : URL.parse(`https://${host}`)
    return url?.hostname === this.host && (url.port === '' || url.origin === this.origin)
  }

  /** The preview this browser sees, or the answer to a request that is not the app's. */
  async route(request: Request): Promise<LivePreview | Response> {
    const { pathname } = new URL(request.url)
    if (pathname === `${SECOND_PORT_PATHS}open` && request.method === 'GET')
      return new Response(PAGE, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
      })
    // The proxy's way here, for `podium setup`. It says nothing a stranger could not see.
    if (pathname === `${SECOND_PORT_PATHS}check`)
      return Response.json(
        { podiumPreviewPort: true, browserHeaders: request.headers.get('sec-fetch-site') },
        { headers: { 'cache-control': 'no-store' } },
      )
    if (!request.headers.has('origin') && !request.headers.has('sec-fetch-site'))
      return say(403, BROWSER_TOO_OLD.message)
    if (!this.mayAsk(request)) return say(403, 'Another site may not use this preview.')
    if (pathname === `${SECOND_PORT_PATHS}enter`) return await this.enter(request)
    if (
      request.headers.has('service-worker') ||
      request.headers.get('sec-fetch-dest') === 'serviceworker'
    )
      return say(403, 'Podium runs no service workers on its second preview port.')
    return this.seen(request) ?? say(404, ENDED)
  }

  private seen(request: Request): LivePreview | undefined {
    const [grant, ...more] = cookiesNamed(request, GRANT_COOKIE)
    return grant === undefined || more.length > 0 ? undefined : this.grants.get(grant)
  }

  /** The app's own pages, and a page load: the grant is a cookie, which other pages' requests carry. */
  private mayAsk(request: Request): boolean {
    const origin = request.headers.get('origin')
    if (origin !== null) return origin === this.origin
    const site = request.headers.get('sec-fetch-site')
    if (site === 'same-origin' || site === 'none') return true
    return (
      site !== null &&
      request.method === 'GET' &&
      request.headers.get('sec-fetch-mode') === 'navigate'
    )
  }

  private async enter(request: Request): Promise<Response> {
    if (
      request.method !== 'POST' ||
      request.headers.get('origin') !== this.origin ||
      request.headers.get('content-type') !== 'application/json' ||
      !(Number(request.headers.get('content-length') ?? Number.NaN) <= MAX_ENTER_BYTES)
    )
      return say(400, ENDED)
    const asked = (await request.json().catch(() => null)) as {
      code?: unknown
      control?: unknown
      planted?: unknown
    } | null
    const code = this.codes.get(String(asked?.code))
    const last = this.seen(request)
    if (!code || code.preview.signal.aborted) return say(404, ENDED)
    // The frame was loaded again: this browser sees the preview already.
    if (code.used || code.until < this.now())
      return last === code.preview ? new Response(null, { status: 204 }) : say(404, ENDED)
    code.used = true
    if (asked?.control !== true || typeof asked.planted !== 'boolean')
      return say(403, 'This browser keeps no cookies here, so Podium cannot show the app in it.')
    // Any of the three is enough. What the browser calls itself makes this stricter, never looser.
    const planted =
      asked.planted ||
      cookiesNamed(request, TRY_COOKIE).length > 0 ||
      isWebKitAgent(request.headers.get('user-agent') ?? '')
    const attributes = 'Path=/; Secure; HttpOnly; SameSite=Lax'
    const forgetTry = (headers: Headers) => {
      for (const name of [TRY_COOKIE, CONTROL_COOKIE])
        headers.append('set-cookie', `${name}=; Max-Age=0; ${attributes}`)
    }
    if (planted && !(await code.preview.allowScriptCookies())) {
      const refused = say(403, TOO_MANY_PEOPLE)
      forgetTry(refused.headers)
      return refused
    }
    if (!(await code.preview.mayGoOn().catch(() => false))) return say(404, ENDED)

    const headers = new Headers({ 'cache-control': 'no-store' })
    if (last !== code.preview) {
      last?.end(LAST_APP)
      headers.set('clear-site-data', '"cache", "storage"')
    }
    const grant = secret()
    this.grants.set(grant, code.preview)
    this.forgetWith(code.preview, this.grants, grant)
    headers.append('set-cookie', `${GRANT_COOKIE}=${grant}; ${attributes}`)
    forgetTry(headers)
    return new Response(null, { status: 204, headers })
  }

  private forgetWith(preview: LivePreview, from: Map<string, unknown>, key: string): void {
    const forget = () => from.delete(key)
    if (preview.signal.aborted) forget()
    else preview.signal.addEventListener('abort', forget, { once: true })
  }
}
