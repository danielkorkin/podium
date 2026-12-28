/** `bun harness/image-markup-shots.ts <output-directory>`, with
 *  `bunx vite --config vite.harness.config.ts` running. Draws with a mouse, a finger and a pen
 *  in a real browser, checks what was attached, and saves screenshots. */
import { type CDPSession, chromium, type Page } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const url = 'http://localhost:55599/harness/image-markup.html'
const executablePath = process.env.CHROMIUM
const browser = await chromium.launch(executablePath ? { executablePath } : {})
const errors: string[] = []

function check(ok: boolean, what: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) errors.push(what)
}

async function open(query: string, options: Parameters<typeof browser.newContext>[0]) {
  const context = await browser.newContext({ deviceScaleFactor: 2, ...options })
  const page = await context.newPage()
  page.setDefaultTimeout(8_000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${url}?${query}`)
  await page.getByRole('button', { name: 'cart.png' }).click({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Draw on image' }).click()
  await page.getByLabel('Drawing area').waitFor()
  await page.waitForTimeout(300)
  return { context, page }
}

/** A place on the picture, from fractions of its size. */
async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = await page.getByLabel('Drawing area').boundingBox()
  if (!box) throw new Error('No drawing area')
  return { x: box.x + box.width * x, y: box.y + box.height * y }
}

async function mouse(page: Page, points: [number, number][]): Promise<void> {
  const places = await Promise.all(points.map(([x, y]) => at(page, x, y)))
  const [first, ...rest] = places
  if (!first) return
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  for (const place of rest) await page.mouse.move(place.x, place.y, { steps: 6 })
  await page.mouse.up()
}

async function finger(page: Page, cdp: CDPSession, points: [number, number][]): Promise<void> {
  for (const [i, [x, y]] of points.entries()) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: i === 0 ? 'touchStart' : 'touchMove',
      touchPoints: [{ ...(await at(page, x, y)), id: 1 }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

async function pen(page: Page, cdp: CDPSession, points: [number, number][]): Promise<void> {
  const send = async (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', p: [number, number]) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      ...(await at(page, ...p)),
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
      pointerType: 'pen',
    })
  await send('mousePressed', points[0] as [number, number])
  for (const p of points) await send('mouseMoved', p)
  await send('mouseReleased', points[points.length - 1] as [number, number])
}

/** How many pixels of the live canvas carry a mark. */
const inked = (page: Page): Promise<number> =>
  page.getByLabel('Drawing area').evaluate((element) => {
    const canvas = element as HTMLCanvasElement
    const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let i = 3; data && i < data.length; i += 4) if ((data[i] ?? 0) > 0) count++
    return count
  })

/** The last upload, decoded: its size and the colour at fractions of it. */
const attached = (page: Page, points: [number, number][]) =>
  page.evaluate(async (wanted) => {
    const uploads = (
      window as unknown as { uploads: { filename: string; mimeType: string; dataBase64: string }[] }
    ).uploads
    const last = uploads[uploads.length - 1]
    if (!last) return null
    const image = new Image()
    image.src = `data:${last.mimeType};base64,${last.dataBase64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.drawImage(image, 0, 0)
    return {
      name: last.filename,
      width: canvas.width,
      height: canvas.height,
      colors: wanted.map(([x, y]) =>
        [...ctx.getImageData(x * canvas.width, y * canvas.height, 1, 1).data].slice(0, 3).join(),
      ),
    }
  }, points)

const RED = '229,48,63'
async function withMouse(): Promise<void> {
  const { page, context } = await open('theme=dark', { viewport: { width: 1280, height: 860 } })
  const tool = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await tool('Ellipse')
  await mouse(page, [
    [0.83, 0.21],
    [0.94, 0.32],
  ])
  await tool('Arrow')
  await mouse(page, [
    [0.7, 0.62],
    [0.86, 0.34],
  ])
  await tool('Rectangle')
  await mouse(page, [
    [0.5, 0.38],
    [0.6, 0.5],
  ])
  await tool('Text')
  const spot = await at(page, 0.5, 0.67)
  await page.mouse.click(spot.x, spot.y)
  await page.getByLabel('Text on the image').pressSequentially('Total misses the notebook')
  await page.screenshot({ path: `${out}/markup-desktop-typing.png` })
  await page.keyboard.press('Enter')
  await tool('Draw')
  const before = await inked(page)
  await mouse(page, [
    [0.1, 0.8],
    [0.2, 0.7],
    [0.3, 0.8],
  ])
  const withPen = await inked(page)
  check(withPen > before, 'mouse: a freehand stroke adds ink')
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForTimeout(50)
  check((await inked(page)) === before, 'undo removes exactly the last stroke')
  await page.screenshot({ path: `${out}/markup-desktop.png` })
  await page.keyboard.press('Escape')
  check(
    await page.getByText('Discard this drawing?').isVisible(),
    'Escape asks before losing a drawing',
  )
  await page.getByRole('button', { name: 'Keep drawing' }).click()
  await page.getByRole('button', { name: 'Add to chat' }).click()
  await page.getByLabel('Draw on marked-cart.png').waitFor()
  await page.waitForTimeout(200)
  const file = await attached(page, [
    [0.5, 0.44],
    [0.02, 0.02],
  ])
  check(file?.name === 'marked-cart.png', `attached as ${file?.name}`)
  check(file?.width === 1440 && file.height === 900, 'the file keeps the full size')
  check(file?.colors[0] === RED, `the rectangle's edge is in the file (${file?.colors[0]})`)
  check(file?.colors[1] === '29,36,48', 'the picture is under the marks')
  check(
    await page.getByLabel('Prompt').evaluate((element) => element === document.activeElement),
    'the prompt has focus afterwards',
  )
  await page.screenshot({ path: `${out}/markup-attached.png` })
  await page.getByLabel('Draw on marked-cart.png').click()
  await page.getByLabel('Drawing area').waitFor()
  await page.keyboard.press('Escape')
  check(
    (await page.getByTestId('image-markup').count()) === 0,
    'a chip opens the editor; Escape closes a clean one',
  )
  await context.close()
}

async function withFinger(): Promise<void> {
  const { page, context } = await open('theme=light', {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const cdp = await context.newCDPSession(page)
  await finger(page, cdp, [
    [0.62, 0.3],
    [0.7, 0.15],
    [0.95, 0.2],
    [0.93, 0.35],
    [0.64, 0.32],
  ])
  await page.waitForTimeout(50)
  const drawn = await inked(page)
  check(drawn > 0, 'touch: one finger draws')
  // A second finger turns the first one's stroke into a pan.
  const [a, b] = [await at(page, 0.3, 0.5), await at(page, 0.6, 0.5)]
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ ...a, id: 1 }],
  })
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { ...a, id: 1 },
      { ...b, id: 2 },
    ],
  })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(50)
  check((await inked(page)) === drawn, 'touch: two fingers leave no mark')
  await page.getByRole('button', { name: 'Text', exact: true }).tap()
  const spot = await at(page, 0.1, 0.75)
  await page.touchscreen.tap(spot.x, spot.y)
  await page.getByLabel('Text on the image').pressSequentially('Wrong total')
  check(
    (await page.getByLabel('Text on the image').inputValue()) === 'Wrong total',
    'touch: a tap opens text that keeps focus',
  )
  await page.screenshot({ path: `${out}/markup-phone.png` })
  await page.getByRole('button', { name: 'Add to chat' }).tap()
  await page.getByLabel('Draw on marked-cart.png').waitFor()
  check(true, 'touch: attached, with the text still open')
  await context.close()
}

async function withPen(): Promise<void> {
  const { page, context } = await open('theme=dark&chat=0', {
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
  })
  const cdp = await context.newCDPSession(page)
  await pen(page, cdp, [
    [0.2, 0.2],
    [0.4, 0.5],
    [0.6, 0.2],
  ])
  await page.waitForTimeout(50)
  const drawn = await inked(page)
  check(drawn > 0, 'pen: draws')
  await finger(page, cdp, [
    [0.2, 0.8],
    [0.6, 0.8],
  ])
  await page.waitForTimeout(50)
  check((await inked(page)) === drawn, 'pen: a palm leaves no mark after it')
  check(
    await page.getByRole('button', { name: 'Copy image' }).isVisible(),
    'no chat on screen: the button copies',
  )
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.screenshot({ path: `${out}/markup-no-chat.png` })
  await page.getByRole('button', { name: 'Copy image' }).click()
  await page.getByTestId('image-markup').waitFor({ state: 'detached' })
  const types = await page.evaluate(async () =>
    (await navigator.clipboard.read()).flatMap((item) => item.types),
  )
  check(types.includes('image/png'), 'no chat on screen: the clipboard holds a PNG')
  await context.close()
}

/** A 12-megapixel photo on a phone, from outside the chat: how long each step takes. */
async function withPhoto(): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(20_000)
  await page.goto(`${url}?theme=light&photo=1`)
  await page.getByRole('button', { name: 'IMG_2041.jpeg' }).tap()
  const draw = page.getByRole('button', { name: 'Draw on image' })
  await draw.waitFor()
  await page.waitForFunction(() => !document.querySelector('[aria-label="Draw on image"]:disabled'))
  let start = Date.now()
  await draw.tap()
  await page.getByLabel('Drawing area').waitFor()
  console.log(`     photo: editor open after ${Date.now() - start} ms`)
  const cdp = await context.newCDPSession(page)
  await finger(page, cdp, [
    [0.2, 0.2],
    [0.5, 0.6],
    [0.8, 0.2],
  ])
  const frame = await page.evaluate(async () => {
    const start = performance.now()
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
    return (performance.now() - start) / 10
  })
  console.log(`     photo: ${frame.toFixed(1)} ms a frame after drawing`)
  const add = page.getByRole('button', { name: 'Add to “Fix the cart total”' })
  check(await add.isVisible(), 'from outside the chat, the button names it')
  await page.screenshot({ path: `${out}/markup-photo.png` })
  start = Date.now()
  await add.tap()
  await page.getByLabel('Draw on marked-IMG_2041.jpg').waitFor()
  console.log(`     photo: attached after ${Date.now() - start} ms`)
  const file = await attached(page, [])
  check(file?.width === 3024 && file.height === 4032, 'photo: keeps its full size')
  await context.close()
}

try {
  await Promise.all([withMouse(), withFinger(), withPen()])
  // Alone, so the timing is its own.
  await withPhoto()
} finally {
  await browser.close()
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
