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
 *   that. Nothing the server sees tells the two apart.
 * - A REMINDER TO CLOSE IT (POD-134). Before another app opens, the page here asks a service worker
 *   of Podium's own which pages of this origin are open, and waits until none is. IT PROTECTS FROM
 *   FORGETTING, NOT FROM AN APP: `about:blank`, script-written and `blob:` pages are on no
 *   browser's list (tested in Chromium and WebKit), and the server believes what the page says.
 *   A browser that runs no service workers here is not asked: a web view in an iOS or macOS app has
 *   none, and Chromium refuses them behind a certificate it does not trust.
 * - NO SERVICE WORKERS OF AN APP: one would answer for the next app too, and for the pages here.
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
/** How long that page may then wait for the person to close the last app's pages. */
const CLOSE_MS = 10 * 60_000
const MAX_ENTER_BYTES = 1024
/** Grants whose app is remembered after their preview ended. */
const MAX_LAST_APPS = 1000
export const SECOND_PORT_PATHS = '/__podium/'

const secret = (): string => randomBytes(16).toString('base64url')

/** Names the open pages of this origin but Podium's own; it handles no requests. */
const WORKER = `addEventListener('install', () => skipWaiting())
addEventListener('message', (event) => event.waitUntil((async () => {
  const all = await clients.matchAll({ includeUncontrolled: true, type: 'all' })
  event.ports[0].postMessage(all.filter(({ url }) => new URL(url).pathname !== '${SECOND_PORT_PATHS}open').length)
})()))`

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
  const say = (text) => { document.getElementById('say').textContent = text }
  const wait = (ms) => new Promise((done) => setTimeout(done, ms))
  // How many pages of the last app are open. Undefined: no answer.
  const left = async () => {
    const worker = await navigator.serviceWorker.register('${SECOND_PORT_PATHS}worker.js', { scope: '${SECOND_PORT_PATHS}' })
    const { port1, port2 } = new MessageChannel()
    const answer = new Promise((done) => { port1.onmessage = ({ data }) => done(data) })
    ;(worker.active ?? worker.waiting ?? worker.installing).postMessage('', [port2])
    return await answer
  }
  const closed = async () => {
    // A web view in an app may have none, and no tabs either.
    if (!('serviceWorker' in navigator)) return true
    const start = Date.now()
    // A SecurityError: this browser runs no worker here, whatever the person closes.
    const never = (error) => error.name === 'SecurityError' ? 0 : undefined
    while (Date.now() - start < ${CLOSE_MS}) {
      const open = await Promise.race([left().catch(never), wait(3000)])
      if (open === 0) return true
      // Podium's own pane needs a moment to take the last app away.
      if (Date.now() - start > 2500)
        say(open === undefined
          ? 'Podium could not check whether a page of the last app is still open, so it does not open this one yet. Close every other tab and window at ' + location.host + '.'
          : 'A page of the last app is still open in this browser. Close every other tab and window at ' + location.host + ', and this app opens by itself. Left open, it could read and use this app.')
      await wait(500)
    }
    return false
  }
  let text = 'The preview could not be opened. Open it again from Podium.'
  try {
    const asked = { code, control: await set('${CONTROL_COOKIE}'), planted: await set('${TRY_COOKIE}') }
    const enter = async (more) => await fetch('${SECOND_PORT_PATHS}enter', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...asked, ...more }),
    })
    let answer = await enter()
    forget('${CONTROL_COOKIE}')
    forget('${TRY_COOKIE}')
    if (answer.status === 409 && (await closed())) answer = await enter({ looked: true })
    if (answer.ok) return location.replace('/')
    if (answer.status !== 409) text = await answer.text()
  } catch {}
  say(text)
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

const appOf = ({ input: { machineId, root, port } }: LivePreview): string =>
  JSON.stringify([machineId, root, port])

interface Code {
  readonly preview: LivePreview
  until: number
  used: boolean
}

export class SecondPort {
  private readonly codes = new Map<string, Code>()
  private readonly grants = new Map<string, LivePreview>()
  /** The app each grant was for, also after its preview ended: the same one needs no check. */
  private readonly lastApps = new Map<string, string>()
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
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'",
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
    if (pathname === `${SECOND_PORT_PATHS}worker.js`)
      return new Response(WORKER, {
        headers: { 'content-type': 'text/javascript', 'cache-control': 'no-store' },
      })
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
      looked?: unknown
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

    const app = appOf(code.preview)
    const [lastGrant] = cookiesNamed(request, GRANT_COOKIE)
    const sameApp = lastGrant !== undefined && this.lastApps.get(lastGrant) === app
    if (!sameApp && asked.looked !== true) {
      // Its pane closes when it ends; what is open after that, the person has to close.
      last?.end(LAST_APP)
      code.used = false
      code.until = this.now() + CLOSE_MS
      const look = say(409, 'Pages of the last app may be open.')
      forgetTry(look.headers)
      return look
    }

    const headers = new Headers({ 'cache-control': 'no-store' })
    if (last !== code.preview) {
      last?.end(LAST_APP)
      headers.set('clear-site-data', '"cache", "storage"')
    }
    const grant = secret()
    this.grants.set(grant, code.preview)
    this.forgetWith(code.preview, this.grants, grant)
    this.lastApps.set(grant, app)
    for (const old of this.lastApps.keys()) {
      if (this.lastApps.size <= MAX_LAST_APPS) break
      this.lastApps.delete(old)
    }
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
