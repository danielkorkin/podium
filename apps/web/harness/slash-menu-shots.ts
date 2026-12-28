// Drives and screenshots the `/` menu harness (POD-21). Start it first with
// `bun --bun x vite --config vite.harness.config.ts` from apps/web.
// Usage: CHROMIUM=<headless shell> bun harness/slash-menu-shots.ts <outDir>
import { chromium, type Page } from '@playwright/test'

const out = process.argv[2] ?? '.'
const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
)
const errors: string[] = []
async function open(query: string, width = 720): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 420 } })
  page.on('pageerror', (error) => errors.push(`${query}: ${error.message}`))
  await page.goto(`http://localhost:55599/harness/slash-menu.html?width=${width}&${query}`)
  // The first page load can wait for Vite to optimise dependencies and reload.
  await page.locator('textarea').waitFor({ timeout: 90_000 })
  page.setDefaultTimeout(5_000)
  await page.locator('textarea').click()
  return page
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${out}/${name}.png` })
const expectThat = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok' : 'FAILED'}  ${what}`)
  if (!ok) errors.push(what)
}

const page = await open('')
const box = page.locator('textarea')
await page.keyboard.type('/')
await page.getByRole('option').first().waitFor()
await shot(page, '1-all-commands')
await page.keyboard.type('re')
await shot(page, '2-filtered')
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Enter')
expectThat((await box.inputValue()) === '/code-review ', 'arrow and Enter insert the second row')
expectThat((await page.getByRole('option').count()) === 0, 'the menu closes after an insert')
await box.fill('')
await page.keyboard.type('/compact')
await page.keyboard.press('Enter')
expectThat(
  (await page.getByTestId('sent').innerText()).trim() === '/compact',
  'Enter sends /compact',
)
expectThat((await page.getByRole('option').count()) === 0, 'the menu closes after a send')
await page.keyboard.type('/')
await page.keyboard.press('Escape')
expectThat((await page.getByRole('option').count()) === 0, 'Escape closes the menu')
expectThat((await box.inputValue()) === '/', 'Escape keeps the text')

await box.fill('')
await page.keyboard.type('/pd')
await page.getByRole('option').first().click()
expectThat((await box.inputValue()) === '/pdf ', 'a click inserts the row')

await box.fill('')
await page.keyboard.type('/mod')
await shot(page, '6-terminal-command')

const light = await open('theme=light')
await light.keyboard.type('/')
await light.getByRole('option').first().waitFor()
await shot(light, '3-light')
const narrow = await open('compact', 360)
await narrow.keyboard.type('/')
await narrow.getByRole('option').first().waitFor()
await shot(narrow, '4-narrow')
const offline = await open('state=offline')
await offline.keyboard.type('/')
await offline.getByTestId('slash-menu-status').waitFor()
await shot(offline, '5-machine-offline')
await browser.close()
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
