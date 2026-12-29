/**
 * POD-24: a server whose previews have a second port gives a Safari user a sign-in cookie that is
 * no weaker than the one every other server gives, and guards it after the port was turned off.
 * Real servers, the real sign-in route.
 */
import { createServer } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { previewPortListens } from '../../cli/src/setup-second-port'
import {
  MEMBERS,
  startTwoMemberInstance,
  type TwoMemberInstance,
} from './test-support/two-member-instance'

const SAFARI = {
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/160.0.0.0 Mobile/15E148 Safari/604.1',
}
const HOST = { publicUrl: 'https://podium.example', trustedProxyHops: 1 }

const instances: TwoMemberInstance[] = []
afterEach(async () => {
  for (const instance of instances.splice(0)) await instance.close()
})

async function server(config: Record<string, unknown>) {
  const instance = await startTwoMemberInstance({ config: { ...HOST, ...config } })
  instances.push(instance)
  const ask = async (
    path: string,
    userAgent: string,
    cookie?: string,
    body?: unknown,
    site = 'same-origin',
  ) =>
    await fetch(new URL(path, instance.origin), {
      method: body ? 'POST' : 'GET',
      headers: {
        host: 'podium.example',
        ...(site === 'same-origin' ? { origin: HOST.publicUrl } : {}),
        'x-forwarded-proto': 'https',
        'sec-fetch-site': site,
        'user-agent': userAgent,
        ...(cookie ? { cookie } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  /** The sign-in cookie of a new sign-in: its name, its value, and everything a browser obeys. */
  const signIn = async (userAgent: string) => {
    const { email, password } = MEMBERS.alice
    const answer = await ask('/auth/login', userAgent, undefined, { email, password })
    expect(answer.status, await answer.clone().text()).toBe(200)
    const set = answer.headers.getSetCookie().filter((c) => /session_token=[^;]/.test(c))
    expect(set).toHaveLength(1)
    const [pair = '', ...attributes] = (set[0] as string).split('; ')
    const at = pair.indexOf('=')
    return { name: pair.slice(0, at), value: pair.slice(at + 1), attributes: attributes.sort() }
  }
  const signedIn = async (userAgent: string, cookie: string) =>
    (await ask('/auth/members/list', userAgent, cookie)).status === 200
  /** What a page on another port of the host gets, with the person's cookie. */
  const fromAnApp = async (cookie: string) =>
    (await ask('/auth/members/list', SAFARI.mac, cookie, undefined, 'same-site')).status
  /** Opening Podium in a browser that sends no `Sec-Fetch-Site`. */
  const inAnOldBrowser = async () =>
    await fetch(instance.origin, {
      headers: { host: 'podium.example', 'x-forwarded-proto': 'https', accept: 'text/html' },
    })
  return { signIn, signedIn, fromAnApp, inAnOldBrowser }
}

it('gives Safari a cookie at least as strict as any other server does, and reads no other', async () => {
  const today = await server({})
  const withPort = await server({
    signInCookies: 'http-only',
    preview: { secondPort: 8443 },
  })
  for (const agent of Object.values(SAFARI)) {
    const usual = await today.signIn(agent)
    expect(usual.name).toBe('__Secure-podium.session_token')
    expect(await today.signedIn(agent, `${usual.name}=${usual.value}`)).toBe(true)

    const cookie = await withPort.signIn(agent)
    expect(cookie.name).toBe('__Host-Http-podium.session_token')
    expect(cookie.attributes).toEqual(usual.attributes)
    expect(cookie.attributes).toEqual(expect.arrayContaining(['HttpOnly', 'Path=/', 'Secure']))
    expect(cookie.attributes.filter((attribute) => /^domain/i.test(attribute))).toEqual([])
    expect(await withPort.signedIn(agent, `${cookie.name}=${cookie.value}`)).toBe(true)
    expect(await withPort.signedIn(agent, `${usual.name}=${cookie.value}`)).toBe(false)
  }
}, 60_000)

it('answers podium setup on this computer, for the host name of the second port only', async () => {
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
  const origin = 'https://podium.example:8443'
  expect(await previewPortListens(port, origin)).toBe(false)
  await server({ signInCookies: 'http-only', preview: { secondPort: 8443, port } })
  expect(await previewPortListens(port, origin)).toBe(true)
  expect(await previewPortListens(port, 'https://other.example:8443')).toBe(false)
}, 60_000)

it('still refuses an app that was left open when the port was turned off', async () => {
  const off = await server({ signInCookies: 'http-only' })
  const cookie = await off.signIn(SAFARI.mac)
  const pair = `${cookie.name}=${cookie.value}`
  expect(await off.signedIn(SAFARI.mac, pair)).toBe(true)
  expect(await off.fromAnApp(pair)).toBe(403)
  const old = await off.inAnOldBrowser()
  expect([old.status, await old.text()]).toEqual([403, expect.stringContaining('too old')])
}, 60_000)
