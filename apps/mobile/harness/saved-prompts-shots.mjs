/** Picks and fills in a saved prompt at phone size, photographing each step. */
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const out = resolve(process.argv[2] ?? '/tmp/phone-saved-prompts')
const url = 'http://localhost:8099/saved-prompts-harness.html'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.PW_EXEC })
const errors = []
const expect = (what, ok) => ok || errors.push(`not so: ${what}`)

async function phone(name, { query = '', width = 390, height = 844 } = {}) {
  const page = await browser.newPage({
    ...{ viewport: { width, height }, deviceScaleFactor: 2 },
    ...{ hasTouch: true, isMobile: true },
  })
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
  await page.goto(url + query)
  await page.getByTestId('composer-bar').waitFor()
  await page.evaluate(() => document.fonts.ready)
  const shot = (step) => page.screenshot({ path: `${out}/${name}-${step}.png` })
  const field = page.locator('textarea')
  const selected = () =>
    field.evaluate((node) => node.value.slice(node.selectionStart, node.selectionEnd))
  const open = async () => {
    await page.getByRole('button', { name: 'Insert a saved prompt' }).tap()
    await page.getByTestId('saved-prompts').waitFor()
    await page.waitForTimeout(700)
  }
  return { page, shot, field, selected, open }
}

async function fill(name, options) {
  const { page, shot, field, selected, open } = await phone(name, options)
  await field.fill('First look at the diff. Then stop.')
  await field.evaluate((node) => node.setSelectionRange(23, 23))
  await page.waitForTimeout(100)
  await shot('1-box')
  await open()
  await shot('2-list')
  await page.getByRole('button', { name: 'Review a change' }).tap()
  await page.getByTestId('composer-unfilled').waitFor()
  await page.waitForTimeout(200)
  await shot('3-inserted')
  const start = 'First look at the diff. Review {{branch}} for bugs. Look hardest at {{area}}.'
  expect(`${name}: at the cursor`, (await field.inputValue()) === `${start} Then stop.`)
  expect(`${name}: first place`, (await selected()) === '{{branch}}')
  await page.keyboard.type('issue/85')
  await page.getByRole('button', { name: 'Fill in area' }).tap()
  expect(`${name}: tapped place`, (await selected()) === '{{area}}')
  await shot('4-next')
  await page.keyboard.type('the cursor')
  expect(
    `${name}: filled in`,
    (await field.inputValue()) ===
      'First look at the diff. Review issue/85 for bugs. Look hardest at the cursor. Then stop.',
  )
  expect(`${name}: names gone`, (await page.getByTestId('composer-unfilled').count()) === 0)
  await page.close()
}

async function search() {
  const { page, shot, open } = await phone('many', { query: '?count=9' })
  await open()
  await shot('1-list')
  await page.getByLabel('Search saved prompts').fill('release')
  expect('search', (await page.getByRole('button', { name: /^Prompt/ }).count()) === 0)
  await shot('2-search')
  await page.close()
}

try {
  await Promise.all([
    fill('dark'),
    fill('small-busy', { query: '?busy', width: 320, height: 568 }),
    search(),
  ])
} finally {
  await browser.close()
}
console.log(errors.length ? errors.join('\n') : `Saved prompts work; screenshots in ${out}`)
process.exit(errors.length ? 1 : 0)
