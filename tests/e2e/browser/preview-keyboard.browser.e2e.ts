import { type ChildProcess, spawn } from 'node:child_process'
import { expect, type Page, test } from '@playwright/test'
import { harnessScratchRepo } from '../harness-env'
import { openApp } from './_harness'

/**
 * A PREVIEWED APP THAT GRABS THE KEYBOARD GETS NO KEY TYPED IN PODIUM (POD-111), beside the field
 * or in a hidden tab. Only a real browser shows it: where a key goes is decided outside the page.
 */

const CHECKOUT = harnessScratchRepo(Number(process.env.PORT ?? 8799))
const SHOT = process.env.PODIUM_SHOT_DIR

/**
 * `/heard` gives every key the page got. The page waits for each to arrive, so none is missed when
 * the guard closes it. It takes the keyboard while `window.grabs` is true.
 */
const GRABBER = `
const keys = []
const page = \`<!doctype html><title>Grabber</title><body style="margin:0;font:15px system-ui"><h1>Shop</h1>
<input id=trap aria-label=Trap style="width:300px;height:60px"><button id=buy onclick="this.textContent='bought'">Buy</button>
<script>
addEventListener('keydown', (event) => {
  const said = new XMLHttpRequest()
  said.open('POST', '/heard', false)
  said.send(event.key)
}, true)
window.grabs = true
setInterval(() => { if (!window.grabs) return; window.focus(); document.getElementById('trap').focus() }, 20)
</script>\`
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/heard' && request.method === 'POST') keys.push(await request.text())
    if (pathname === '/heard') return Response.json(keys)
    return new Response(page, { headers: { 'content-type': 'text/html' } })
  },
})
process.stdout.write(String(server.port))
`
const TEXT = 'the quick brown fox jumps over the lazy dog'
let app: ChildProcess
let port: string
test.beforeAll(async () => {
  app = spawn('bun', ['-e', GRABBER], { cwd: CHECKOUT, stdio: ['ignore', 'pipe', 'inherit'] })
  port = String(await new Promise((said) => app.stdout?.once('data', said)))
})
test.afterAll(() => {
  app?.kill()
})
const heard = async () => (await (await fetch(`http://127.0.0.1:${port}/heard`)).json()) as string[]

/**
 * Show the app on this port. The pane opens the only running app by itself once the machine has
 * said which there are, so the list may go away between a look at it and a click in it.
 */
async function openPreview(page: Page, appPort: string): Promise<void> {
  // The agent's terminal may still be loading. It takes the keyboard when it is there, also from
  // the menu.
  const entry = page.getByTestId('new-panel-preview')
  await expect(async () => {
    if (!(await entry.isVisible()))
      await page.locator('button[aria-label="New panel"]:visible').first().click({ timeout: 1_000 })
    await entry.click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  const ports = page.getByTestId('preview-ports')
  const all = page.getByRole('button', { name: 'All ports' })
  const chosen = page.getByTestId('preview-pane').getByText(`localhost:${appPort}`, { exact: true })
  await expect(async () => {
    await expect(ports.or(all).first()).toBeVisible({ timeout: 1_000 })
    if (await chosen.isVisible()) return
    if (await all.isVisible()) await all.click({ timeout: 1_000 })
    await page.getByLabel('Another port').fill(appPort, { timeout: 1_000 })
    await page.getByRole('button', { name: 'Open', exact: true }).click({ timeout: 1_000 })
    await expect(chosen).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 30_000 })
}

/** Fields of Podium's page, as a dialog or a chat puts them there. */
const addFields = (page: Page) =>
  page.evaluate(() => {
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;left:0;bottom:0;z-index:9999;background:#fff'
    box.innerHTML =
      '<textarea id="e2e-text"></textarea><input id="e2e-password" type="password"><button id="e2e-button">x</button>'
    document.body.append(box)
  })

/**
 * The field got what was typed. WebKit can drop the one key pressed in the milliseconds in which the
 * guard closes the page: it reaches neither Podium nor the page.
 */
async function fieldGot(page: Page, text: string, browserName: string): Promise<void> {
  const allowed = [text]
  if (browserName === 'webkit')
    for (let i = 0; i < text.length; i++) allowed.push(text.slice(0, i) + text.slice(i + 1))
  await expect
    .poll(async () => allowed.includes(await page.locator('#e2e-text').inputValue()))
    .toBe(true)
}

test('a previewed app gets no key typed in Podium', async ({ page, isMobile, browserName }) => {
  test.skip(isMobile, 'the desktop pane')
  test.setTimeout(90_000)
  const shot = async (name: string) => {
    if (SHOT)
      await page.screenshot({
        animations: 'disabled',
        path: `${SHOT}/preview-keyboard-${name}.png`,
        clip: { x: 0, y: 48, width: 1280, height: 780 },
      })
  }
  await page.setViewportSize({ width: 1280, height: 860 })
  await openApp(page)
  await openPreview(page, port)
  const frame = page.getByTestId('preview-frame')
  const inApp = page.frameLocator('[data-testid=preview-frame]')
  const gone = page.getByTestId('frame-gone')
  await expect(inApp.locator('#buy')).toBeVisible()
  await addFields(page)

  // The app has the keyboard when the person is in it: the grabber works.
  await inApp.locator('#trap').click()
  await page.keyboard.press('Q')
  await expect.poll(heard).toEqual(['Q'])

  // In a field beside it, the app is gone before the first key, and the field gets them all.
  await page.locator('#e2e-text').click()
  await page.keyboard.type(TEXT, { delay: 15 })
  expect(await heard()).toEqual(['Q'])
  await fieldGot(page, TEXT, browserName)
  await expect(gone).toContainText('took the keyboard')
  await shot('taken')

  // It comes back on a press, and the person can use it.
  await gone.getByRole('button', { name: 'Show it again' }).click()
  await inApp.locator('#buy').click()
  await expect(inApp.locator('#buy')).toHaveText('bought')

  // No frame at all while a password is typed; back when the field is left.
  await page.locator('#e2e-password').click()
  await expect(frame).toHaveCount(0)
  await page.keyboard.type('hunter2', { delay: 15 })
  await expect(page.locator('#e2e-password')).toHaveValue('hunter2')
  await shot('password')
  await page.locator('#e2e-button').click()
  expect(await heard()).toEqual(['Q'])
  // Safari gives a pressed button no keyboard, so there the guard needs a moment to see it.
  await expect(gone).toHaveCount(0)
  await expect(inApp.locator('#buy')).toHaveText('Buy')

  // The same from a tab nobody sees, with the agent's tab in front. The terminal takes the keyboard
  // as it comes to the front, and the guard would close a grabbing page right then. So this one
  // starts to grab only when it is hidden and the person types.
  const grabs = (on: boolean) =>
    inApp.locator('html').evaluate((_, value) => {
      Object.assign(window, { grabs: value })
    }, on)
  await grabs(false)
  const preview = page.locator('[data-tab-drag-id]:visible').filter({ hasText: /preview/i })
  await expect(preview).toHaveCount(1)
  const id = await preview.getAttribute('data-tab-drag-id')
  await page.locator(`[data-tab-drag-id]:visible:not([data-tab-drag-id="${id}"])`).first().click()
  await expect(frame).toBeHidden()
  await expect(frame).toHaveCount(1)
  await page.locator('#e2e-text').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(TEXT, { delay: 15 })
  await expect(frame).toHaveCount(1)
  await grabs(true)
  // Slow enough to outlast the one second a browser may hold back a hidden page's timer.
  await page.keyboard.type(TEXT, { delay: 40 })
  await expect(frame).toHaveCount(0)
  expect(await heard()).toEqual(['Q'])
  await fieldGot(page, TEXT + TEXT, browserName)
  await shot('hidden')
})

/** An app that leaves the keyboard alone stays, and one click goes back to it. */
test('a well-behaved app stays while the person types', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the desktop pane')
  test.setTimeout(90_000)
  const calm = spawn(
    'bun',
    [
      '-e',
      `const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('<!doctype html><title>Calm</title><input id=name aria-label=Name style="width:300px;height:60px">', { headers: { 'content-type': 'text/html' } }) }); process.stdout.write(String(s.port))`,
    ],
    { cwd: CHECKOUT, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  try {
    const calmPort = String(await new Promise((said) => calm.stdout?.once('data', said)))
    await page.setViewportSize({ width: 1280, height: 860 })
    await openApp(page)
    await openPreview(page, calmPort)
    const name = page.frameLocator('[data-testid=preview-frame]').locator('#name')
    await expect(name).toBeVisible()
    await addFields(page)
    await name.click()
    await page.keyboard.type('Ada')
    await page.locator('#e2e-text').click()
    await page.keyboard.type(TEXT)
    await expect(page.locator('#e2e-text')).toHaveValue(TEXT)
    // Still the same page, with what was typed in it.
    await expect(name).toHaveValue('Ada')
    // The first click goes to Podium's layer and gives the app the keyboard back.
    const cover = page.getByTestId('frame-cover')
    await expect(cover).toBeVisible()
    await cover.click({ position: { x: 40, y: 30 } })
    await expect(cover).toHaveCount(0)
    await name.click()
    await page.keyboard.type(' L')
    await expect(name).toHaveValue('Ada L')
    await expect(page.locator('#e2e-text')).toHaveValue(TEXT)
    await expect(page.getByTestId('frame-gone')).toHaveCount(0)

    // In a hidden tab it stays loaded too, also while the person types.
    const tabs = page.locator('[data-tab-drag-id]:visible')
    const preview = tabs.filter({ hasText: /preview/i })
    await expect(preview).toHaveCount(1)
    const id = await preview.getAttribute('data-tab-drag-id')
    await page.locator(`[data-tab-drag-id]:visible:not([data-tab-drag-id="${id}"])`).first().click()
    const frame = page.getByTestId('preview-frame')
    await expect(frame).toBeHidden()
    await expect(frame).toHaveCount(1)
    await page.locator('#e2e-text').click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(TEXT)
    await expect(page.locator('#e2e-text')).toHaveValue(TEXT)
    await page.locator(`[data-tab-drag-id="${id}"]:visible`).click()
    await expect(name).toHaveValue('Ada L')
    await expect(page.getByTestId('frame-gone')).toHaveCount(0)
  } finally {
    calm.kill()
  }
})
