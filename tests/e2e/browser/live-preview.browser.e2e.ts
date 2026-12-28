import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { TRPC_REQUEST_HEADERS } from '@podium/protocol'
import { harnessScratchRepo } from '../harness-env'
import { openApp, RELAY } from './_harness'

/**
 * A LIVE PREVIEW IN A REAL BROWSER (POD-16): the served web app frames a running app at an address
 * of its own, its hot reload socket works, and nothing it tries reaches Podium. Run in Chromium and
 * WebKit, which treat a `Domain=localhost` cookie differently.
 */

/** The checkout the harness's first task works in. */
const CHECKOUT = harnessScratchRepo(Number(process.env.PORT ?? 8799))
const SHOT = process.env.PODIUM_SHOT_DIR

/** A small dev server: a page, a hot reload socket, and what a hostile app would try. */
const APP = `
const page = \`<!doctype html><title>Orders</title>
<style>body{font:15px system-ui;margin:0;color:#1d2733}header{padding:18px 28px;background:#143d59;color:#fff;font-weight:600}
main{padding:24px 28px}li{padding:10px 0;border-bottom:1px solid #dfe5ea;list-style:none;display:flex;justify-content:space-between}ul{padding:0;max-width:420px}</style>
<header>Orders</header><main><p id=live>Connecting</p><ul><li>Blue mug<b>12.00</b><li>Tea towel<b>9.50</b><li>Notebook<b>7.25</b></ul><p id=tried></p></main>
<script>
document.cookie = 'podium.session_token=planted; Domain=localhost; Path=/'
let left = 'no'
try { if (window.open('/')) left = 'window' } catch {}
if (top !== self) try { top.location = '/' } catch {}
document.getElementById('tried').textContent = 'left the frame: ' + left
const socket = new WebSocket(location.origin.replace('http', 'ws') + '/hot', 'vite-hmr')
socket.onopen = () => socket.send('hello')
socket.onmessage = (event) => { document.getElementById('live').textContent = 'Hot reload: ' + event.data }
</script>\`
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request, server) {
    if (server.upgrade(request)) return
    return new Response(page, { headers: { 'content-type': 'text/html', 'x-frame-options': 'DENY' } })
  },
  websocket: { message: (socket, message) => { socket.send(message + ' from the app') } },
})
process.stdout.write(String(server.port))
`
let app: ChildProcess
let port: number
test.beforeAll(async () => {
  app = spawn('bun', ['-e', APP], { cwd: CHECKOUT, stdio: ['ignore', 'pipe', 'inherit'] })
  port = Number(
    await new Promise((said, failed) => {
      app.stdout?.once('data', said)
      app.once('exit', () => failed(new Error('the app did not start')))
    }),
  )
})
test.afterAll(() => {
  app?.kill()
})

test('a running app shows inside Podium and cannot reach it', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(isMobile, 'the desktop pane')
  const shot = async (name: string) => {
    // Without the header, which names this computer and its accounts.
    if (SHOT)
      await page.screenshot({
        path: `${SHOT}/preview-${browserName}-${name}.png`,
        clip: { x: 0, y: 48, width: 1280, height: 780 },
      })
  }
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1280, height: 860 })
  await openApp(page)
  await page.locator('button[aria-label="New panel"]:visible').first().click()
  await page.getByTestId('new-panel-preview').click()

  // Found by the machine, or typed.
  const ports = page.getByTestId('preview-ports')
  const pane = page.getByTestId('preview-pane')
  await expect(ports.or(pane)).toBeVisible()
  if (await ports.isVisible()) {
    const found = ports.getByRole('button', { name: `localhost:${port}` })
    await expect(found.or(pane)).toBeVisible({ timeout: 20_000 })
    await shot('ports')
    if (await found.isVisible()) await found.click()
  }
  const frame = page.frameLocator('[data-testid=preview-frame]')
  await expect(frame.locator('#live')).toHaveText('Hot reload: hello from the app')
  await expect(frame.locator('#tried')).toHaveText('left the frame: no')
  await expect(pane).toContainText(`localhost:${port}`)
  await shot('app')

  // Podium is where it was, signed in as it was, and the app's cookie never reached it.
  expect(new URL(page.url()).hostname).toBe('localhost')
  const cookies = await page.context().cookies(new URL(page.url()).origin)
  expect(cookies.filter((cookie) => cookie.value === 'planted')).toEqual([])

  // An own tab: Chromium shows the app, WebKit says where to go instead.
  const url = await page.getByTestId('preview-frame').getAttribute('src')
  const tab = await page.context().newPage()
  const answer = await tab.goto(url as string)
  if (browserName === 'webkit') {
    expect(answer?.status()).toBe(403)
    await expect(tab.getByRole('heading')).toHaveText('Open this preview in Podium')
    await expect(pane.getByText('Open in browser')).toHaveCount(0)
    await expect(pane.getByText('use Chrome or Firefox')).toBeVisible()
    if (SHOT) await tab.screenshot({ path: `${SHOT}/preview-webkit-own-tab.png` })
  } else {
    await expect(tab.locator('#live')).toHaveText('Hot reload: hello from the app')
    await expect(pane.getByRole('button', { name: 'Open in browser' })).toHaveAttribute(
      'href',
      url as string,
    )
  }
  const planted = await page.context().cookies(new URL(page.url()).origin)
  expect(planted.filter((cookie) => cookie.value === 'planted')).toEqual([])
  await tab.close()

  // Closing the app leaves a page that waits for it, not a broken frame.
  await page.getByRole('button', { name: 'All ports' }).click()
  await expect(ports).toBeVisible()
  await shot('ports-after')
})

test('the project’s own command is read, allowed, run and stopped', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the desktop pane')
  test.setTimeout(90_000)
  const shot = async (name: string) => {
    if (SHOT)
      await page.screenshot({
        animations: 'disabled',
        path: `${SHOT}/preview-run-${name}.png`,
        clip: { x: 0, y: 48, width: 1280, height: 780 },
      })
  }
  const folder = join(CHECKOUT, '.podium')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(CHECKOUT, 'orders.js'), `console.log('Orders is starting');${APP}`)
  writeFileSync(join(folder, 'project.json'), JSON.stringify({ version: 1, run: 'bun orders.js' }))
  try {
    await page.setViewportSize({ width: 1280, height: 860 })
    await openApp(page)
    await page.locator('button[aria-label="New panel"]:visible').first().click()
    await page.getByTestId('new-panel-preview').click()
    const ports = page.getByTestId('preview-ports')
    const all = page.getByRole('button', { name: 'All ports' })
    await expect(ports.or(all).first()).toBeVisible()
    // The app that already runs opens by itself; the list is behind it.
    await all.click({ timeout: 20_000 })
    const section = page.getByTestId('preview-project-app')
    await section.getByRole('button', { name: 'Review commands' }).click()
    const review = page.getByTestId('project-commands-review')
    await expect(review).toContainText('bun orders.js')
    await shot('review')
    await review.getByRole('button', { name: 'Allow and run app' }).click()

    const frame = page.frameLocator('[data-testid=preview-frame]')
    await expect(frame.locator('#live')).toHaveText('Hot reload: hello from the app', {
      timeout: 30_000,
    })
    const started = await page.getByTestId('preview-frame').getAttribute('title')
    expect(started).not.toBe(`App on port ${port}`)
    await all.click()
    await expect(section).toContainText('Running')
    await expect(section).toContainText('Orders is starting')
    await shot('running')
    await section.getByRole('button', { name: 'Stop' }).click()
    await expect(section.getByRole('button', { name: 'Run app' })).toBeVisible()
    await expect(ports.getByText(`localhost:${started?.split(' ').at(-1)}`)).toHaveCount(0)
  } finally {
    rmSync(folder, { recursive: true, force: true })
    rmSync(join(CHECKOUT, 'orders.js'), { force: true })
  }
})

test('the phone opens the app of a session from its menu', async ({
  page,
  isMobile,
  browserName,
}) => {
  test.skip(!isMobile, 'the phone screen')
  test.setTimeout(120_000)
  const http = RELAY.replace(/^ws/, 'http')
  async function ask<T>(path: string, data: unknown): Promise<T> {
    const response = await page.request.post(`${http}/trpc/${path}`, {
      data,
      headers: TRPC_REQUEST_HEADERS,
    })
    expect(response.ok(), await response.text()).toBe(true)
    return ((await response.json()) as { result: { data: T } }).result.data
  }
  const issue = await ask<{ id: string }>('issues.create', {
    repoPath: CHECKOUT,
    title: 'Order page',
    startNow: false,
  })
  const { sessionId } = await ask<{ sessionId: string }>('sessions.create', {
    cwd: CHECKOUT,
    issueId: issue.id,
    agentKind: 'claude-code',
    title: 'Order page',
  })
  const shot = async (name: string) => {
    if (SHOT) await page.screenshot({ path: `${SHOT}/preview-phone-${browserName}-${name}.png` })
  }
  await page.goto(`/mobile/session/${sessionId}?server=${RELAY}&e2e=1`, {
    waitUntil: 'domcontentloaded',
  })
  await page.getByLabel('Session actions').click({ timeout: 60_000 })
  await page.getByText('App Preview', { exact: true }).click()
  const frame = page.frameLocator('[data-testid=preview-frame]')
  await expect(frame.locator('#live')).toHaveText('Hot reload: hello from the app', {
    timeout: 30_000,
  })
  await expect(frame.locator('#tried')).toHaveText('left the frame: no')
  await shot('app')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByText('Running apps')).toBeVisible()
  await expect(page.getByText(`localhost:${port}`)).toBeVisible()
  await shot('ports')
})
