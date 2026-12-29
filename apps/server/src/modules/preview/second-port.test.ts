import { asMachineId, asUserId } from '@podium/model'
import type { PreviewOpenInput } from '@podium/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeServer } from '../../gateway/native-socket'
import { servePreview } from './listener'
import { LivePreviews, type PreviewOpener } from './live-previews'
import { type PreviewRelay, previewRequestHeaders } from './relay'
import { TOO_MANY_PEOPLE } from './script-cookies-rule'
import { GRANT_COOKIE, SecondPort } from './second-port'
import { PreviewViews } from './views'

const ORIGIN = 'https://podium.example:8443'
const INPUT: PreviewOpenInput = {
  machineId: asMachineId('m'),
  root: '/work/task',
  port: 5173,
  how: 'detected',
}
let secondPort: SecondPort
let previews: LivePreviews
let onePerson: boolean
let ownTask: boolean
let recheck: (member?: never) => void
let ended: [string, string | undefined][]
let toApp: { path: string; cookie: string | null }[]
let views: PreviewViews

beforeEach(() => {
  vi.useFakeTimers()
  onePerson = false
  ownTask = true
  ended = []
  toApp = []
  secondPort = new SecondPort(ORIGIN)
  views = new PreviewViews((id, value) => ended.push([id, value.message]))
  previews = new LivePreviews({
    relay: {
      open: async () => ({
        open: true,
        closed: new Promise(() => {}),
        close: () => {},
        fetch: async ({ path, headers }: { path: string; headers: [string, string][] }) => {
          const seen = previewRequestHeaders(headers, { origin: ORIGIN, port: 5173 })
          toApp.push({ path, cookie: new Headers(seen as [string, string][]).get('cookie') })
          return { status: 200, statusText: 'OK', headers: [], body: null }
        },
      }),
    } as unknown as PreviewRelay,
    views,
    addresses: () => ({ localPort: 4000, secondPort }),
    hasCheckout: async () => true,
    isOwnTask: async () => ownTask,
    hasOnePerson: async () => onePerson,
    frameAncestors: [],
    onChange: (listener) => {
      recheck = listener as never
      return () => {}
    },
  })
})
afterEach(() => {
  previews.dispose()
  vi.useRealTimers()
})

const opener = (over: Partial<PreviewOpener> = {}): PreviewOpener => ({
  memberId: asUserId('alice'),
  credentialId: 'phone',
  mayUse: async () => true,
  page: 'https://podium.example',
  onThisComputer: false,
  ...over,
})
const opened = async (input = INPUT, by = opener()) => {
  const answer = await previews.open(input, by)
  if (!answer.ok) throw new Error(answer.message)
  expect(answer).toMatchObject({ oneUse: true, thisComputerOnly: false })
  expect(answer.url).toMatch(/^https:\/\/podium\.example:8443\/__podium\/open#[\w-]{22}$/)
  return { ...answer, code: new URL(answer.url).hash.slice(1) }
}
const ask = async (path: string, headers: Record<string, string> = {}, body?: string) =>
  (await servePreview(
    new Request(`http://127.0.0.1:4000${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'sec-fetch-site': 'same-origin',
        ...(body === undefined
          ? {}
          : {
              origin: ORIGIN,
              'content-type': 'application/json',
              'content-length': String(body.length),
            }),
        ...headers,
        host: 'podium.example:8443',
      },
      ...(body === undefined ? {} : { body }),
    }),
    { requestIP: () => ({ address: '127.0.0.1' }) } as unknown as NativeServer<never>,
    { find: () => undefined, secondPort },
  )) as Response
const enter = async (code: string, cookie = '', result: object = {}, headers = {}) => {
  const answer = await ask(
    '/__podium/enter',
    { ...(cookie ? { cookie } : {}), ...headers },
    JSON.stringify({ code, control: true, planted: false, looked: true, ...result }),
  )
  const set = answer.headers.getSetCookie().find((value) => value.startsWith(`${GRANT_COOKIE}=`))
  return { answer, set, cookie: set?.split(';')[0] ?? '' }
}

describe('the way in', () => {
  it('is a code of one use, traded for an HttpOnly cookie no app sees', async () => {
    const { code } = await opened()
    const { answer, set, cookie } = await enter(code)
    expect(answer.status).toBe(204)
    expect(set).toMatch(
      /^__Host-Http-podium-preview=[\w-]{22}; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    )
    expect((await ask('/a?b', { cookie: `mine=1; ${cookie}` })).status).toBe(200)
    expect(toApp).toEqual([{ path: '/a?b', cookie: 'mine=1' }])
    // Another browser with the same address gets nothing; this one may load its frame again.
    expect((await enter(code)).answer.status).toBe(404)
    const again = await enter(code, cookie)
    expect([again.answer.status, again.set]).toEqual([204, undefined])
  })

  it('is closed a minute later, without a code, and to a planted pair of cookies', async () => {
    const { code } = await opened()
    expect((await enter('x'.repeat(22))).answer.status).toBe(404)
    vi.setSystemTime(Date.now() + 60_001)
    expect((await enter(code)).answer.status).toBe(404)
    expect((await ask('/')).status).toBe(404)
    const { cookie } = await enter((await opened()).code)
    expect((await ask('/', { cookie: `${cookie}; ${cookie}` })).status).toBe(404)
  })

  it('is for a worktree of the person’s own task, from Podium’s own host over https', async () => {
    ownTask = false
    expect(await previews.open(INPUT, opener())).toMatchObject({ ok: false, reason: 'no-access' })
    ownTask = true
    for (const page of ['http://podium.example', 'https://other.example'])
      expect(await previews.open(INPUT, opener({ page })), page).toMatchObject({
        reason: 'needs-domain',
      })
    const { page: _page, ...native } = opener()
    expect(await previews.open(INPUT, native)).toMatchObject({ ok: true, oneUse: true })
    // On the server's own computer the preview keeps an address of its own.
    expect(await previews.open(INPUT, opener({ onThisComputer: true }))).toMatchObject({
      url: expect.stringContaining('.localhost:4000'),
    })
  })

  it('ends with the preview', async () => {
    const { code } = await opened()
    const { cookie } = await enter(code)
    previews.revokeCredential('phone')
    expect((await ask('/', { cookie })).status).toBe(404)
    expect((await enter(code, cookie)).answer.status).toBe(404)
  })
})

describe('one app at a time', () => {
  it('ends the last one and clears what it stored, never the cookies', async () => {
    const first = await opened()
    const a = await enter(first.code)
    // What an app stored here before a restart of Podium is not known, so it goes too.
    expect(a.answer.headers.get('clear-site-data')).toBe('"cache", "storage"')
    const b = await enter((await opened({ ...INPUT, port: 5174 })).code, a.cookie)
    expect(b.answer.headers.get('clear-site-data')).toBe('"cache", "storage"')
    expect(ended).toEqual([[first.viewId, expect.stringContaining('one at a time')]])
    expect((await ask('/', { cookie: a.cookie })).status).toBe(404)
    expect((await ask('/', { cookie: b.cookie })).status).toBe(200)
  })

  it('keeps what the same app stored', async () => {
    const { cookie } = await enter((await opened()).code)
    const again = await enter((await opened()).code, cookie)
    expect(again.answer.headers.has('clear-site-data')).toBe(false)
    expect(ended).toEqual([])
  })

  it('opens another app only once the browser looked for pages of the last one', async () => {
    const first = await opened()
    const a = await enter(first.code)
    const { code } = await opened({ ...INPUT, port: 5174 })
    const asked = await enter(code, a.cookie, { looked: undefined })
    expect([asked.answer.status, asked.set]).toEqual([409, undefined])
    // The last one ended already, so its pane is gone when the browser looks.
    expect(ended.map(([viewId]) => viewId)).toEqual([first.viewId])
    // The person may take a while to close it, longer than an unused address lives.
    vi.setSystemTime(Date.now() + 5 * 60_000)
    expect((await enter(code, a.cookie)).answer.status).toBe(204)
    expect((await enter(code)).answer.status).toBe(404)
  })

  it('looks also when the last app is not known, and not for the same app', async () => {
    const { code, viewId } = await opened()
    expect((await enter(code, '', { looked: undefined })).answer.status).toBe(409)
    const { cookie } = await enter(code)
    const same = await enter((await opened()).code, cookie, { looked: undefined })
    expect(same.answer.status).toBe(204)
    // Also after its preview ended, as it does a minute after the last view.
    previews.revokeCredential('phone')
    expect(ended.map(([id]) => id)).toEqual([viewId])
    const later = await enter((await opened()).code, same.cookie, { looked: undefined })
    expect(later.answer.status).toBe(204)
  })

  it('serves its own worker, and none of an app', async () => {
    const own = await ask('/__podium/worker.js', { 'sec-fetch-dest': 'serviceworker' })
    expect([own.status, own.headers.get('content-type')]).toEqual([200, 'text/javascript'])
  })

  it('runs no service worker of an app', async () => {
    const { cookie } = await enter((await opened()).code)
    expect((await ask('/sw.js', { cookie, 'service-worker': 'script' })).status).toBe(403)
    expect(toApp).toEqual([])
  })
})

it.each([
  ['another page', { origin: 'https://podium.example' }],
  ['a page without a name', { origin: 'null' }],
  ['an image elsewhere', { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' }],
  ['a browser too old to say', { 'sec-fetch-site': '' }],
])('does not answer %s', async (_who, headers) => {
  const { cookie } = await enter((await opened()).code)
  expect((await ask('/', { cookie, ...headers })).status).toBe(403)
  expect(toApp).toEqual([])
})

describe('a browser where a script can set the name of the sign-in', () => {
  const planted = { planted: true }
  it('sees nothing while the server has a second person', async () => {
    const { answer, set } = await enter((await opened()).code, '', planted)
    expect([answer.status, await answer.text(), set]).toEqual([403, TOO_MANY_PEOPLE, undefined])
    // What the try left behind goes too.
    expect(answer.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^__Host-Http-podium-try=; Max-Age=0;/),
      expect.stringMatching(/^__Host-podium-try=; Max-Age=0;/),
    ])
    // The cookie itself tells, whatever the page says.
    const told = await enter((await opened()).code, '__Host-Http-podium-try=1')
    expect(told.answer.status).toBe(403)
  })

  const AGENT = {
    safari:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Safari/605.1.15',
    'Chrome on an iPhone':
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/160.0.0.0 Mobile/15E148 Safari/604.1',
    chrome:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36',
    none: '',
  }
  it.each(
    (Object.keys(AGENT) as (keyof typeof AGENT)[]).flatMap((agent) =>
      [true, false].flatMap((said) => [true, false].map((sent) => ({ agent, said, sent }))),
    ),
  )('$agent, page says $said, cookie sent $sent: the strictest of the three counts', async ({
    agent,
    said,
    sent,
  }) => {
    const strict = said || sent || agent === 'safari' || agent === 'Chrome on an iPhone'
    for (const alone of [true, false]) {
      onePerson = alone
      const { answer } = await enter(
        (await opened()).code,
        sent ? '__Host-Http-podium-try=1' : '',
        { planted: said },
        { 'user-agent': AGENT[agent] },
      )
      expect(answer.status, `one person: ${alone}`).toBe(strict && !alone ? 403 : 204)
    }
  })

  it('sees nothing without a result', async () => {
    onePerson = true
    for (const result of [{ control: false }, { planted: undefined }, { control: undefined }])
      expect((await enter((await opened()).code, '', result)).answer.status).toBe(403)
  })

  it('sees the app while there is one person, and until there are two', async () => {
    onePerson = true
    const { code, viewId } = await opened()
    const { cookie } = await enter(code, '', planted)
    expect((await ask('/', { cookie })).status).toBe(200)
    recheck()
    await vi.advanceTimersByTimeAsync(0)
    expect(ended).toEqual([])
    onePerson = false
    recheck()
    await vi.advanceTimersByTimeAsync(0)
    expect(ended).toEqual([[viewId, TOO_MANY_PEOPLE]])
    expect((await ask('/', { cookie })).status).toBe(404)
  })

  it('does not end the previews of other browsers', async () => {
    onePerson = true
    const { cookie } = await enter((await opened()).code)
    onePerson = false
    recheck()
    await vi.advanceTimersByTimeAsync(0)
    expect((await ask('/', { cookie })).status).toBe(200)
  })
})
