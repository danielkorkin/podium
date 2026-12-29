/**
 * `podium setup` → LIVE PREVIEWS ON A SECOND PORT (POD-24), the only place that turns it on or off:
 * whoever reads the risks has a terminal on the server, and a browser that cannot sign in any more
 * is never needed to undo it.
 *
 * Turned on, it is checked through the real addresses, because the protections rest on what the
 * proxy passes along (server/second-port-guard.ts). A check that fails and is not fixed turns it
 * off again. The sign-in's cookie name stays: a previewed app may have left a cookie under the old
 * one, which must never sign anybody in.
 */
import { createServer } from 'node:net'
import {
  loadConfig,
  type PodiumConfig,
  resolvePreviewSecondPort,
  resolvePublicUrl,
  resolveSetting,
  saveConfig,
} from '@podium/runtime/config'
import { isCancel, type SetupIO } from './setup-ui'

const DEFAULT_PORT = 8443
/** What Funnel can listen on (tailscale.com/docs/features/tailscale-funnel). */
const FUNNEL_PORTS = [443, 8443, 10_000]
/** The preview port opens after `/health` answers, so a restart that is done does not mean it is. */
const LISTEN_BUDGET_MS = 15_000
const LISTEN_STEP_MS = 250

export const SECOND_PORT_RISKS = [
  'Phones and other computers can then open live previews without a domain of their own. The',
  'previewed app runs on the same host name as Podium, which a preview domain avoids. If you can',
  'set one up, do that instead: docs/live-previews.md.',
  '',
  'What Podium does about it: an app cannot read or use your Podium sign-in, and Podium answers',
  'nothing the app asks of it. Each person can preview only the worktrees of their own tasks.',
  '',
  'What remains, and what you accept:',
  '• Everybody is signed out once now, and signs in again.',
  '• An app you preview, or a package it uses, can sign you out of Podium. While its page is open',
  '  it can do that again and again: close the page, then sign in.',
  '• Podium then clears all cookies of this host name. Other programs on it are signed out too, and',
  '  an app can read and change their cookies, unless those are HttpOnly.',
  '• A password manager may offer your Podium password on the app’s page, because the host name is',
  '  the same. Never type or fill it in there. Podium asks for it on its own port only.',
  '• iPhone, iPad and Safari show previews here only while this server has ONE person. There an app',
  '  can sign a signed-out browser in as somebody else. Inviting a second person ends them.',
  '• If a page of the last app is still open in a tab or window, it can read and use the next app',
  '  you preview. Close it first.',
  '• An old browser that does not send the Sec-Fetch-Site header can no longer sign in to Podium at',
  '  all, and says so. It takes at least Safari 16.4 (iOS 16.4), Chrome 76 or Firefox 90.',
  '  This stays when you turn the port off. Only removing signInCookies from config.json by hand',
  '  afterwards, and a restart, end it. That signs everybody out again, and Podium then no longer',
  '  refuses other ports of this host name: close every page of a previewed app first.',
  '• Previews show one app at a time per browser, and no service workers.',
  '• Tested in Chromium and in Safari in the iPhone simulator, not on a real iPhone or in Firefox.',
].join('\n')

export interface SecondPortDeps {
  /** Restart Podium with the new settings; throws when it does not come back. */
  restart: () => Promise<void>
  /** Why the addresses do not work as they must; undefined when they do. */
  check: (publicUrl: string, previewOrigin: string) => Promise<string | undefined>
  /** Whether Podium's preview port answers on this computer now, without the proxy. */
  listens: (port: number, previewOrigin: string) => Promise<boolean>
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** A port of this computer that nothing uses. */
  freePort: (from: number) => Promise<number>
}

/**
 * Podium always listens for previews on 127.0.0.1, whatever address it is bound to. It knows its
 * second port by the `Host` a browser would send, so that goes along.
 */
export async function previewPortListens(port: number, previewOrigin: string): Promise<boolean> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/__podium/check`, {
      headers: { host: new URL(previewOrigin).host },
      redirect: 'manual',
      signal: AbortSignal.timeout(1_500),
    })
    const said = (await answer.json()) as { podiumPreviewPort?: unknown } | null
    return said?.podiumPreviewPort === true
  } catch {
    return false
  }
}

/** Ask the addresses themselves, as a browser and as a hostile app would. */
export async function checkSecondPort(
  publicUrl: string,
  previewOrigin: string,
  ask: (url: string, headers: Record<string, string>) => Promise<Response> = (url, headers) =>
    fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(10_000) }),
): Promise<string | undefined> {
  const podium = `${new URL(publicUrl).origin}/version`
  try {
    const answer = await ask(`${previewOrigin}/__podium/check`, { 'sec-fetch-site': 'none' })
    const said = (await answer.json().catch(() => null)) as {
      podiumPreviewPort?: unknown
      browserHeaders?: unknown
    } | null
    if (said?.podiumPreviewPort !== true)
      return `${previewOrigin} does not reach Podium's preview port. Check the port it forwards to, and that it passes the Host header on.`
    if (said.browserHeaders !== 'none')
      return `The proxy at ${previewOrigin} removes the browser's Sec-Fetch headers, which Podium needs.`
  } catch (error) {
    return `${previewOrigin} does not answer from this machine: ${(error as Error).message}`
  }
  try {
    if ((await ask(podium, { 'sec-fetch-site': 'same-origin' })).status !== 200)
      return `${podium} does not answer Podium's own pages.`
    const hostile: Record<string, string>[] = [
      { 'sec-fetch-site': 'same-site' },
      { origin: previewOrigin },
    ]
    for (const headers of hostile)
      if ((await ask(podium, headers)).status !== 403)
        return `Podium at ${publicUrl} did not refuse a request from the preview port. The proxy must send X-Forwarded-Proto: https and pass Origin and the Sec-Fetch headers on.`
    // As much as an app can make a browser send: 180 cookies of 4 kB.
    const flood = Array.from({ length: 180 }, (_, i) => `c${i}=${'x'.repeat(4000)}`).join('; ')
    const answer = await ask(podium, { 'sec-fetch-site': 'same-origin', cookie: flood })
    if (answer.headers.get('podium-cookies-cleared') !== '1')
      return 'The proxy refuses requests with many cookies before Podium sees them. An app could then lock a browser out of Podium. Let it pass 1 MB of request headers (nginx: large_client_header_buffers 4 1m).'
  } catch (error) {
    return `${podium} does not answer from this machine: ${(error as Error).message}`
  }
  return undefined
}

async function freePort(from: number): Promise<number> {
  for (let port = from; port < from + 100; port++) {
    const free = await new Promise<boolean>((said) => {
      const server = createServer()
      server.once('error', () => said(false))
      server.listen(port, '127.0.0.1', () => server.close(() => said(true)))
    })
    if (free) return port
  }
  throw new Error(`No free port between ${from} and ${from + 100}.`)
}

const realDeps: SecondPortDeps = {
  restart: async () => {
    const { restartCommand } = await import('./cli-lifecycle')
    await restartCommand({ out: () => {} })
  },
  check: async (publicUrl, previewOrigin) => await checkSecondPort(publicUrl, previewOrigin),
  listens: previewPortListens,
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  freePort,
}

export const secondPortIsOn = (config: PodiumConfig = loadConfig()): boolean =>
  config.preview?.secondPort !== undefined

function turnedOff(config: PodiumConfig): PodiumConfig {
  const { preview: { secondPort: _off, ...preview } = {}, ...rest } = config
  return { ...rest, ...(Object.keys(preview).length > 0 ? { preview } : {}) }
}

async function restarted(io: SetupIO, deps: SecondPortDeps): Promise<boolean> {
  const spinner = io.spinner()
  spinner.start('Restarting Podium…')
  try {
    await deps.restart()
    spinner.stop('Podium restarted.')
    return true
  } catch (error) {
    spinner.error((error as Error).message)
    return false
  }
}

/** Podium's own port first: until it listens, a failure through the proxy says nothing about that. */
async function problemWith(
  io: SetupIO,
  deps: SecondPortDeps,
  at: { publicUrl: string; origin: string; port: number },
): Promise<string | undefined> {
  const spinner = io.spinner()
  spinner.start('Checking the preview port…')
  const deadline = deps.now() + LISTEN_BUDGET_MS
  while (!(await deps.listens(at.port, at.origin))) {
    if (deps.now() >= deadline) {
      spinner.error('The preview port is not open.')
      return `Podium itself does not listen on its preview port ${at.port} on this computer. Another program may use that port. \`podium logs\` says why.`
    }
    await deps.sleep(LISTEN_STEP_MS)
  }
  const problem = await deps.check(at.publicUrl, at.origin)
  if (problem === undefined) spinner.stop('The preview port answers.')
  else spinner.error('The check failed.')
  return problem
}

async function turnOff(io: SetupIO, deps: SecondPortDeps): Promise<void> {
  saveConfig(turnedOff(loadConfig()))
  if (await restarted(io, deps))
    io.success('Previews on a second port are off. Nobody is signed out by this.')
  else io.warn('The setting is saved. Start Podium with `podium restart`.')
  io.step('You can also close the port in your proxy now.')
}

/** What the operator's proxy must do for the new port. */
function proxyStep(io: SetupIO, config: PodiumConfig, publicPort: number, port: number): void {
  const exposure = { 'tailscale-serve': 'serve', 'tailscale-funnel': 'funnel' }[
    config.networkOption as string
  ]
  if (exposure)
    io.command(
      `tailscale ${exposure} --bg --https=${publicPort} http://127.0.0.1:${port}`,
      'Run this in another terminal (with sudo if Tailscale asks for it):',
    )
  else
    io.note(
      [
        `• serve HTTPS on port ${publicPort} of the same host name, with the same certificate`,
        `• forward everything there to http://127.0.0.1:${port}, WebSockets included`,
        '• pass Host, Origin and the Sec-Fetch headers on, on both ports',
        '• pass 1 MB of request headers on both ports (nginx: large_client_header_buffers 4 1m)',
        '• open the port in the firewall',
      ].join('\n'),
      'Your reverse proxy needs to:',
    )
}

export async function secondPortStep(
  io: SetupIO,
  given: Partial<SecondPortDeps> = {},
): Promise<void> {
  const deps = { ...realDeps, ...given }
  const config = loadConfig()
  if (secondPortIsOn(config)) {
    const off = await io.confirm({
      message: `Previews on port ${config.preview?.secondPort} are on. Turn them off?`,
      initialValue: false,
    })
    if (!isCancel(off) && off) await turnOff(io, deps)
    else io.step('Nothing changed.')
    return
  }

  const domain = resolveSetting('previewDomain', config).value
  if (domain) {
    io.step(`This server has the preview domain ${domain}, which is safer. No port is needed.`)
    return
  }
  const publicUrl = resolvePublicUrl(config, process.env)
  if (
    !publicUrl ||
    'refusal' in (resolvePreviewSecondPort(withPort(config, 1), process.env) ?? {})
  ) {
    io.error('This needs an https address for Podium first: "Change how this machine is reached".')
    return
  }
  if (config.networkOption === 'cloudflare-tunnel') {
    io.error('A Cloudflare quick tunnel has no second port. Use another way to reach this machine.')
    return
  }

  io.note(SECOND_PORT_RISKS, 'Previews on a second port')
  const accepted = await io.confirm({
    message: 'I read this. Turn it on, and sign everybody out once?',
    initialValue: false,
  })
  if (isCancel(accepted) || !accepted) return io.step('Nothing changed.')

  const funnel = config.networkOption === 'tailscale-funnel'
  const own = Number(new URL(publicUrl).port || 443)
  const asked = await io.text({
    message: 'Which port should other devices use for previews?',
    initialValue: String(DEFAULT_PORT === own ? DEFAULT_PORT + 1 : DEFAULT_PORT),
    validate: (value) => {
      const port = Number(value)
      if (!Number.isInteger(port) || port < 1 || port > 65_535) return 'A number from 1 to 65535.'
      if (port === own) return 'Podium itself uses this one.'
      if (funnel && !FUNNEL_PORTS.includes(port))
        return `Tailscale Funnel can use only ${FUNNEL_PORTS.join(', ')}.`
      return undefined
    },
  })
  if (isCancel(asked)) return io.step('Nothing changed.')
  const publicPort = Number(asked)
  const port =
    resolveSetting('previewPort', config).value ??
    (await deps.freePort(resolveSetting('port', config).value + 20))

  proxyStep(io, config, publicPort, port)
  const prepared = await io.confirm({
    message: 'Done — turn previews on and check them?',
    initialValue: true,
  })
  if (isCancel(prepared) || !prepared) return io.step('Nothing changed.')
  const next = withPort(config, publicPort)
  saveConfig({
    ...next,
    preview: { ...next.preview, port },
    signInCookies: 'http-only',
  })
  if (!(await restarted(io, deps))) return await turnOff(io, deps)

  const origin = new URL(`https://${new URL(publicUrl).hostname}:${publicPort}`).origin
  for (;;) {
    const problem = await problemWith(io, deps, { publicUrl, origin, port })
    if (problem === undefined) {
      io.success(`Previews on other devices are on, at ${origin}.`)
      io.step('To turn them off, run `podium setup` here again. No browser sign-in is needed.')
      return
    }
    io.warn(problem)
    const again = await io.confirm({ message: 'Check again? No turns it off.', initialValue: true })
    if (isCancel(again) || !again) break
  }
  await turnOff(io, deps)
}

function withPort(config: PodiumConfig, secondPort: number): PodiumConfig {
  return { ...config, preview: { ...config.preview, secondPort } }
}
