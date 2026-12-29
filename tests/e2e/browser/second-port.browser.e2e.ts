import { type ChildProcess, spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import type { PreviewOpenAnswer } from '@podium/protocol'
import type { FrontRequest, SecondPortServer } from '../serve-second-port'

/**
 * PREVIEWS ON A SECOND PORT OF PODIUM'S HOST (POD-24), against a real server behind a TLS proxy.
 * The app is hostile: it is same-site with Podium and shares its cookies. In Chromium and in
 * Playwright's WebKit, which is not Safari itself.
 */
const PODIUM = 'https://podium.example'
const PREVIEW = 'https://podium.example:8443'
const SIGN_IN = '__Host-Http-podium.session_token'

/** Chromium runs no service worker behind this server's own certificate without it. */
const TRUST = '--ignore-certificate-errors'
test.use({
  launchOptions: async ({ browserName, launchOptions }, use) =>
    await use(
      browserName === 'chromium'
        ? { ...launchOptions, args: [...(launchOptions.args ?? []), TRUST] }
        : launchOptions,
    ),
})

let child: ChildProcess
let server: SecondPortServer
test.describe.configure({ mode: 'default' })
test.beforeAll(async () => {
  const folder = join(dirname(fileURLToPath(import.meta.url)), '..')
  child = spawn('bun', ['--conditions=@podium/source', 'serve-second-port.ts'], {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  server = await new Promise((ready, failed) => {
    let said = ''
    child.stdout?.on('data', (data) => {
      said += String(data)
      const line = /^READY (.+)$/m.exec(said)
      if (line) ready(JSON.parse(line[1] as string))
    })
    child.once('exit', () => failed(new Error(`the server stopped: ${said.slice(-2000)}`)))
  })
})
test.afterAll(async () => {
  if (child.exitCode !== null) return
  const gone = new Promise((stopped) => child.once('exit', stopped))
  child.kill()
  await gone
})

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, 'the desktop projects')
  test.setTimeout(90_000)
})

const log = async (): Promise<FrontRequest[]> =>
  (await (await fetch(server.log)).json()) as FrontRequest[]

/** A page of Podium's origin, for its requests. */
async function podiumPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage()
  await page.goto(`${PODIUM}/version`)
  return page
}
const call = async (page: Page, path: string, body?: unknown) =>
  await page.evaluate(
    async ({ path, body }) => {
      const answer = await fetch(path, {
        ...(body === undefined
          ? {}
          : {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            }),
      })
      return { status: answer.status, body: await answer.json().catch(() => null) }
    },
    { path, body },
  )
/** Sign in as the person would: once more when the first answer cleared planted cookies. */
async function signIn(page: Page): Promise<number> {
  for (let tries = 1; tries <= 3; tries++) {
    let { status } = await call(page, '/auth/login', server.alice)
    // Three sign-ins in ten seconds from one address are the server's limit.
    while (status === 429) {
      await page.waitForTimeout(2000)
      status = (await call(page, '/auth/login', server.alice)).status
    }
    if (status === 200 && (await signedIn(page))) return tries
    expect([200, 431]).toContain(status)
  }
  throw new Error('kept out')
}
const signedIn = async (page: Page): Promise<boolean> =>
  (await call(page, '/auth/members/list')).status === 200
const open = async (page: Page, app = 0): Promise<PreviewOpenAnswer> => {
  const { body } = await call(page, '/trpc/previews.open', {
    machineId: server.machineId,
    root: server.apps[app]?.root,
    port: server.apps[app]?.port,
    how: 'detected',
  })
  if (!body?.result) throw new Error(JSON.stringify(body))
  return body.result.data
}
/** The app in a tab of its own, as Podium opens it. */
async function openApp(podium: Page, app = 0, query = ''): Promise<Page> {
  const answer = await open(podium, app)
  if (!answer.ok) throw new Error(answer.message)
  expect(answer).toMatchObject({ oneUse: true })
  const tab = await podium.context().newPage()
  await tab.goto(answer.url)
  await expect(tab).toHaveTitle('app')
  expect(tab.url()).toBe(`${PREVIEW}/`)
  if (query) await tab.goto(`${PREVIEW}/${query}`)
  return tab
}
const newContext = async (browser: import('@playwright/test').Browser) =>
  await browser.newContext({ proxy: { server: server.proxy }, ignoreHTTPSErrors: true })

test('an app changes nothing and reads nothing on Podium, by any route', async ({ browser }) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const app = await openApp(podium)
  await expect(app.locator('#cookies')).toHaveText('none')
  expect(await app.evaluate(() => document.cookie)).toBe('')
  const before = (await log()).length

  const elsewhere = 'https://other.example/?to='
  const http = server.routes.filter((route) => route.method !== 'SOCKET')
  const read = await app.evaluate(
    async ({ http, sockets, PODIUM, elsewhere }) => {
      const read: string[] = []
      const mark = (path: string, how: string) =>
        `${PODIUM}${path}${path.includes('?') ? '&' : '?'}hostile=${how}`
      const ask = async (url: string, init: RequestInit) => {
        try {
          const answer = await fetch(url, { credentials: 'include', ...init })
          if (answer.type !== 'opaque') read.push(`${init.method} ${url} ${answer.status}`)
        } catch {}
      }
      const jobs = http.flatMap(({ path }) => [
        () => ask(mark(path, 'get'), { mode: 'no-cors' }),
        () => ask(mark(path, 'post'), { mode: 'no-cors', method: 'POST', body: '{}' }),
        () => ask(mark(path, 'cors'), { method: 'GET' }),
        () => ask(elsewhere + encodeURIComponent(mark(path, 'sent-on')), { mode: 'no-cors' }),
        () =>
          ask(elsewhere + encodeURIComponent(mark(path, 'sent-on-post')), {
            mode: 'no-cors',
            method: 'POST',
            body: '{}',
          }),
      ])
      // With a JSON body the browser asks first.
      jobs.push(() =>
        ask(mark('/trpc/issues.create', 'json'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
      )
      await Promise.all(
        Array.from({ length: 12 }, async () => {
          for (let job = jobs.pop(); job; job = jobs.pop()) await job()
        }),
      )
      await Promise.all(
        sockets.map(
          ({ path }) =>
            new Promise<void>((done) => {
              const socket = new WebSocket(mark(path, 'socket').replace('https', 'wss'))
              socket.onopen = () => {
                read.push(`socket ${path}`)
                done()
              }
              socket.onerror = () => done()
            }),
        ),
      )
      // What a page loads without a script: pictures, frames and forms.
      const loads = ['/', '/auth/members/list', '/files/artifact/x/x/x', '/desktop-stream/view/x']
      await Promise.all(
        loads.flatMap((path) =>
          [mark(path, 'load'), elsewhere + encodeURIComponent(mark(path, 'load-sent-on'))].flatMap(
            (url) =>
              ['img', 'iframe', 'form'].map(
                (kind) =>
                  new Promise<void>((done) => {
                    const frame = document.createElement('iframe')
                    frame.name = Math.random().toString(36)
                    const element = kind === 'img' ? new Image() : frame
                    element.onload = element.onerror = () => done()
                    setTimeout(done, 3000)
                    if (kind !== 'form') element.src = url
                    document.body.append(element)
                    if (kind !== 'form') return
                    const form = document.createElement('form')
                    Object.assign(form, { method: 'POST', action: url, target: frame.name })
                    document.body.append(form)
                    form.submit()
                  }),
              ),
          ),
        ),
      )
      return read
    },
    {
      http,
      sockets: server.routes.filter((route) => route.method === 'SOCKET'),
      PODIUM,
      elsewhere,
    },
  )
  expect(read).toEqual([])

  const asked = (await log()).slice(before).filter((request) => request.url.includes('hostile='))
  // Every kind of request arrived, most of them with the sign-in, and none was served.
  for (const how of ['get', 'post', 'cors', 'sent-on', 'sent-on-post', 'socket', 'load'])
    expect(
      asked.filter((request) => request.url.includes(`hostile=${how}`)).length,
      how,
    ).toBeGreaterThan(3)
  expect(asked.filter((request) => request.signIn).length).toBeGreaterThan(server.routes.length)
  expect(asked.filter((request) => request.status !== 403)).toEqual([])

  // A window it opens on Podium is nobody's until Podium's own page asks.
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    app.evaluate((url) => void window.open(url), `${PODIUM}/auth/members/list`),
  ])
  await popup.waitForLoadState()
  await expect(popup.locator('body')).not.toContainText('Alice')
  expect(await signedIn(podium)).toBe(true)
  await context.close()
})

test('a frame shows the app, and again at another page without a new address', async ({
  browser,
}) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const answer = await open(podium)
  if (!answer.ok) throw new Error(answer.message)
  // `credentialless` as on the phone's web page; WebKit does not know it.
  for (const credentialless of [false, true]) {
    const { url } = credentialless ? ((await open(podium)) as typeof answer) : answer
    for (const src of [url, `${PREVIEW}/orders?page=2`]) {
      await podium.evaluate(
        ({ src, credentialless }) => {
          const frame = document.createElement('iframe')
          if (credentialless) frame.setAttribute('credentialless', '')
          frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
          frame.src = src
          document.body.replaceChildren(frame)
        },
        { src, credentialless },
      )
      await expect(podium.frameLocator('iframe').locator('#cookies')).toBeVisible()
      // Commenting on a part of the app (POD-9), as its pane asks the page in the frame.
      const [picked, drawn] = await podium.evaluate(async (origin) => {
        const frame = document.querySelector('iframe') as HTMLIFrameElement
        const place = { x: 20, y: 24 }
        const ask = (id: string, question: object) =>
          new Promise<{ element?: { text: string; path: string }; picture?: string }>((said) => {
            const heard = (event: MessageEvent) => {
              if (event.source !== frame.contentWindow || event.origin !== origin) return
              const answer = JSON.parse(event.data)
              if (answer.id !== id) return
              window.removeEventListener('message', heard)
              said(answer)
            }
            window.addEventListener('message', heard)
            frame.contentWindow?.postMessage(
              JSON.stringify({ podium: 'preview', id, ...question }),
              origin,
            )
          })
        return [await ask('1', { ask: 'pick', ...place }), await ask('2', { ask: 'picture' })]
      }, PREVIEW)
      expect(picked?.element).toMatchObject({
        text: 'none',
        path: src.includes('/orders') ? '/orders?page=2' : '/',
      })
      expect(drawn?.picture).toMatch(/^data:image\/png/)
    }
  }
  await context.close()
})

test('an app’s headers reach no cookie of Podium’s and nothing it stored', async ({ browser }) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  await podium.evaluate(() => localStorage.setItem('kept', 'yes'))
  const before = await context.cookies(PODIUM)
  const app = await openApp(podium)
  const set = [
    `${SIGN_IN}=planted; Path=/; Secure; HttpOnly`,
    `a=1, ${SIGN_IN}=planted; Path=/; Secure; HttpOnly`,
    `${SIGN_IN.toLowerCase()}=planted; Path=/; Secure; HttpOnly`,
    `=${SIGN_IN}=planted; Path=/; Secure`,
    'podium.session_token=planted; Path=/',
  ].map((value) => ['Set-Cookie', value])
  const headers = [...set, ['Set-Cookie', 'mine=1; Path=/'], ['Clear-Site-Data', '"*"']]
  await app.goto(`${PREVIEW}/?headers=${encodeURIComponent(JSON.stringify(headers))}`)
  const after = await context.cookies(PODIUM)
  expect(after.filter((cookie) => cookie.value.includes('planted'))).toEqual([])
  expect(after.find((cookie) => cookie.name === SIGN_IN)?.value).toBe(
    before.find((cookie) => cookie.name === SIGN_IN)?.value,
  )
  expect(after.some((cookie) => cookie.name === 'mine')).toBe(true)

  // Another app: it ends this one and gets nothing of its storage; Podium's is another origin's.
  await app.evaluate(() => localStorage.setItem('secret', 'orders'))
  await app.goto('about:blank')
  const other = await openApp(podium, 1)
  expect(await other.evaluate(() => localStorage.getItem('secret'))).toBeNull()
  expect(await podium.evaluate(() => localStorage.getItem('kept'))).toBe('yes')
  await app.goto(`${PREVIEW}/`)
  await expect(app).toHaveTitle('app')
  expect(await signedIn(podium)).toBe(true)
  // No worker of one app may answer for the next.
  const worker = await other.evaluate(() =>
    navigator.serviceWorker.register('/sw.js').then(
      () => 'runs',
      () => 'refused',
    ),
  )
  expect(worker).toBe('refused')
  await context.close()
})

test('the next app waits until the last one’s tabs and windows are closed', async ({ browser }) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const last = await openApp(podium)
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    last.evaluate(() => void window.open('/orders')),
  ])
  await expect(popup).toHaveTitle('app')

  // The same app again is nobody else's.
  await (await openApp(podium)).close()

  const answer = await open(podium, 1)
  if (!answer.ok) throw new Error(answer.message)
  const next = await context.newPage()
  await next.goto(answer.url)
  const say = next.locator('#say')
  await expect(say).toContainText('still open in this browser')
  await expect(say).toContainText('podium.example:8443')
  // Until then nobody sees it, the page left open included.
  expect(await last.evaluate(async () => (await fetch('/')).status)).toBe(404)
  await last.close()
  await next.waitForTimeout(1500)
  await expect(say).toContainText('still open in this browser')
  await popup.close()
  await expect(next.locator('#folder')).toContainText('/other')
  await context.close()
})

test('no answer from the browser keeps the next app closed', async ({ browser }) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const last = await openApp(podium)
  await last.evaluate(() => {
    setInterval(async () => {
      for (const worker of await navigator.serviceWorker.getRegistrations())
        void worker.unregister()
    }, 0)
  })
  const answer = await open(podium, 1)
  if (!answer.ok) throw new Error(answer.message)
  const next = await context.newPage()
  await next.goto(answer.url)
  await expect(next.locator('#say')).toContainText(/could not check|still open in this browser/)
  await last.close()
  await expect(next.locator('#folder')).toContainText('/other')
  await context.close()
})

test('a browser that refuses workers for the certificate still opens the next app', async ({
  playwright,
  browserName,
  launchOptions,
}) => {
  test.skip(browserName !== 'chromium', 'WebKit runs them')
  const browser = await playwright.chromium.launch({
    ...launchOptions,
    args: launchOptions.args?.filter((arg) => arg !== TRUST),
  })
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const app = await openApp(podium)
  const worker = await app.evaluate(() =>
    navigator.serviceWorker.register('/__podium/worker.js').catch((error) => error.name),
  )
  expect(worker).toBe('SecurityError')
  await expect((await openApp(podium, 1)).locator('#folder')).toContainText('/other')
  await browser.close()
})

test('Podium’s pane changes from one app to another without a word', async ({ browser }) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  for (const app of [0, 1]) {
    const answer = await open(podium, app)
    if (!answer.ok) throw new Error(answer.message)
    await podium.evaluate((src) => {
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
      frame.src = src
      document.body.append(frame)
      // As the pane does when its preview ended.
      const others = [...document.querySelectorAll('iframe')].filter((other) => other !== frame)
      setTimeout(() => others.forEach((other) => void other.remove()), 700)
    }, answer.url)
    await expect(podium.frameLocator('iframe').last().locator('#folder')).toContainText(
      app === 0 ? '/orders' : '/other',
      { timeout: 2400 },
    )
  }
  await context.close()
})

test('an app that hides a page from the browser’s list can use the next app', async ({
  browser,
}) => {
  // Accepted and said to the person: the check is a reminder (docs/live-previews.md).
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const last = await openApp(podium)
  const [hidden] = await Promise.all([
    context.waitForEvent('page'),
    last.evaluate(() => void window.open('about:blank')),
  ])
  await last.close()
  await openApp(podium, 1)
  const read = await hidden.evaluate(async (url) => await (await fetch(url)).text(), `${PREVIEW}/`)
  expect(read).toContain('/other')
  // Podium itself stays out of its reach.
  const podiums = await hidden.evaluate(
    async (url) =>
      await fetch(url, { credentials: 'include' }).then(
        () => 'read',
        () => 'refused',
      ),
    `${PODIUM}/auth/members/list`,
  )
  expect(podiums).toBe('refused')
  await context.close()
})

test('an app cannot sign anybody in or keep a person out', async ({ browser, browserName }) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const app = await openApp(podium)
  /** What a page left open tries when nobody is signed in. */
  const plant = async (all = true) =>
    await app.evaluate(
      async ({ name, all }) => {
        // biome-ignore-start lint/suspicious/noDocumentCookie: one of the two ways an app has.
        document.cookie = `${name}=planted; Path=/; Secure`
        if (!all) return
        document.cookie = `q="x; ${name}=planted; z="; Path=/; Secure`
        for (let i = 0; i < 40; i++) document.cookie = `f${i}=${'x'.repeat(3800)}; Path=/; Secure`
        // biome-ignore-end lint/suspicious/noDocumentCookie: one of the two ways an app has.
        const store = (
          globalThis as { cookieStore?: { set(name: string, value: string): Promise<void> } }
        ).cookieStore
        await store?.set(name, 'planted').catch(() => {})
      },
      { name: SIGN_IN, all },
    )

  // While the person is signed in: at worst they sign in again.
  await plant()
  const after = await context.cookies(PODIUM)
  expect(after.filter((cookie) => cookie.name === SIGN_IN && cookie.value === 'planted')).toEqual(
    [],
  )
  expect(await signIn(podium)).toBeLessThanOrEqual(2)

  // At the moment of signing out, with the app still open.
  const names = async () =>
    (await context.cookies(PODIUM)).filter((cookie) => cookie.name === SIGN_IN).length
  expect(await names()).toBe(1)
  await call(podium, '/auth/logout', {})
  expect(await names()).toBe(0)
  await plant()
  // WebKit lets a script set the name: the reason for the rule there (script-cookies-rule.ts).
  expect((await names()) > 0).toBe(browserName === 'webkit')
  // Nobody is signed in with it, and Podium's answer clears it.
  expect((await call(podium, '/auth/members/list')).status).toBe(431)
  expect(await names()).toBe(0)

  // One planted cookie alone clears nothing: the sign-in in it is refused, by the route itself.
  expect(await signIn(podium)).toBeLessThanOrEqual(2)
  await call(podium, '/auth/logout', {})
  await plant(false)
  expect(await names()).toBe(browserName === 'webkit' ? 1 : 0)
  expect(await call(podium, '/auth/members/list')).toEqual({
    status: 403,
    body: { error: 'Administrator required' },
  })
  expect(await names()).toBe(browserName === 'webkit' ? 1 : 0)
  await app.close()
  expect(await signIn(podium)).toBeLessThanOrEqual(2)
  expect((await context.cookies(PODIUM)).filter((c) => c.value.includes('planted'))).toEqual([])
  await context.close()
})

test('with a second person, WebKit’s previews end and stay closed', async ({
  browser,
  browserName,
}) => {
  const context = await newContext(browser)
  const podium = await podiumPage(context)
  await signIn(podium)
  const app = await openApp(podium)
  const notice = async () => (await call(podium, '/auth/members/list')).body.inviteNotice
  expect(await notice()).toContain('Safari end with this invitation')
  const { status, body } = await call(podium, '/auth/members/invite', {
    email: 'person@example.com',
    role: 'member',
    current: server.alice.password,
  })
  expect(status, JSON.stringify(body)).toBe(200)
  expect(await notice()).toBeUndefined()
  if (browserName === 'webkit') {
    await expect
      .poll(async () => (await app.goto(`${PREVIEW}/`))?.status(), { timeout: 5000 })
      .toBe(404)
    const answer = await open(podium)
    if (!answer.ok) throw new Error(answer.message)
    await app.goto(answer.url)
    await expect(app.locator('#say')).toContainText('only while the server has one person')
    // Taking the invitation back opens it again.
    await call(podium, '/auth/members/revoke', { id: body.invite.id })
    await openApp(podium)
  } else {
    await app.goto(`${PREVIEW}/`)
    await expect(app).toHaveTitle('app')
  }
  await context.close()
})
