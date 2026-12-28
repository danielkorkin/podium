import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test'
import { TRPC_REQUEST_HEADERS } from '@podium/protocol'
import { openHome, RELAY } from './_harness'

/**
 * Drawing on an image in the running app (POD-10): the server's own content policy, the real
 * composer and a real upload. The drawing itself, touch rules and the pen are covered by
 * apps/web/harness/image-markup-shots.ts.
 */
test.setTimeout(90_000)
test.skip(({ isMobile }) => isMobile, 'desktop chat; touch is simulated below')
test.use({ hasTouch: true })

const HTTP = RELAY.replace(/^ws/, 'http')

async function rpc<T>(request: APIRequestContext, proc: string, input?: unknown): Promise<T> {
  const response = input
    ? await request.post(`${HTTP}/trpc/${proc}`, { data: input })
    : await request.get(`${HTTP}/trpc/${proc}`, { headers: TRPC_REQUEST_HEADERS })
  if (!response.ok()) throw new Error(`${proc} -> ${response.status()}: ${await response.text()}`)
  return ((await response.json()) as { result: { data: T } }).result.data
}

async function spot(area: Locator, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = await area.boundingBox()
  if (!box) throw new Error('No drawing area')
  return { x: box.x + box.width * x, y: box.y + box.height * y }
}

/** A picture made in the page, so the test carries no image file. */
async function picture(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 750
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 1200, 750)
    ctx.fillStyle = '#1d2430'
    ctx.font = '40px sans-serif'
    ctx.fillText('Total $48.00', 700, 200)
    return canvas.toDataURL('image/png').split(',')[1] as string
  })
  return Buffer.from(base64, 'base64')
}

test('draws on an unsent image and on a sent one, and attaches each result', async ({
  page,
  request,
}) => {
  const cwd = (await rpc<string[]>(request, 'repos.list'))[0]
  if (!cwd) throw new Error('harness registered no repository')
  const title = `Drawing evidence ${Date.now()}`
  const issue = await rpc<{ id: string }>(request, 'issues.create', {
    repoPath: cwd,
    title,
    startNow: false,
  })
  await rpc(request, 'issues.update', { id: issue.id, patch: { stage: 'in_progress' } })
  const { sessionId } = await rpc<{ sessionId: string }>(request, 'sessions.create', {
    agentKind: 'claude-code',
    cwd,
    issueId: issue.id,
    runtimeContract: true,
    title,
  })
  await expect
    .poll(
      async () =>
        (await rpc<{ sessionId: string; status: string }[]>(request, 'sessions.list')).find(
          (session) => session.sessionId === sessionId,
        )?.status,
      { timeout: 30_000 },
    )
    .toBe('live')

  await openHome(page)
  const row = page.getByTestId('unified-issue-row').filter({ hasText: title }).first()
  await row.locator('button.flex-1').first().click({ timeout: 30_000 })
  await page
    .locator('[role="tab"]:visible')
    .filter({ hasText: /^Chat$/ })
    .click({ timeout: 30_000 })
  const composer = page.getByRole('textbox', { name: 'Message the agent…' })
  await expect(composer).toBeVisible()

  // Mouse, on an image that is not sent yet: a second chip, the first one stays.
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'cart.png', mimeType: 'image/png', buffer: await picture(page) })
  await page.getByRole('button', { name: 'Draw on cart.png' }).click()
  const area = page.getByLabel('Drawing area')
  await area.waitFor()
  await page.getByRole('button', { name: 'Ellipse' }).click()
  const from = await spot(area, 0.55, 0.15)
  const to = await spot(area, 0.82, 0.35)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 5 })
  await page.mouse.up()
  if (process.env.MARKUP_SHOTS) {
    await page.screenshot({ path: `${process.env.MARKUP_SHOTS}/app-drawing.png` })
  }
  await page.getByRole('button', { name: 'Add to chat' }).click()
  await expect(page.getByRole('button', { name: 'Draw on marked-cart.png' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Draw on cart.png' })).toBeVisible()
  await expect(composer).toBeFocused()
  await expect(page.getByText('Uploading')).toHaveCount(0)
  if (process.env.MARKUP_SHOTS) {
    await page.screenshot({ path: `${process.env.MARKUP_SHOTS}/app-attached.png` })
  }
  const marker = `see the marks ${Date.now()}`
  await composer.fill(marker)
  await composer.press('Enter')
  await expect(page.getByTestId('attachment-strip')).toHaveCount(0)

  // Touch, on the image as the server now serves it in the transcript.
  await page
    .getByRole('button', { name: /^Open .*marked-cart\.png/ })
    .first()
    .tap()
  await page.getByRole('button', { name: 'Draw on image' }).tap()
  await area.waitFor()
  const cdp = await page.context().newCDPSession(page)
  for (const [i, [x, y]] of (
    [
      [0.2, 0.6],
      [0.4, 0.8],
      [0.6, 0.6],
    ] as const
  ).entries()) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: i === 0 ? 'touchStart' : 'touchMove',
      touchPoints: [await spot(area, x, y)],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.getByRole('button', { name: 'Add to chat' }).tap()
  await expect(page.getByRole('button', { name: /^Draw on marked-/ })).toBeVisible()

  await page.locator('[role="tab"]:visible').filter({ hasText: /^CLI$/ }).click()
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __podium?: { screenText(): string } }).__podium?.screenText(),
      ),
    )
    .toContain(marker)
})
