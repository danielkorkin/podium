/** Picks another agent or model at phone size and sends with it, photographing each step. */
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const out = resolve(process.argv[2] ?? '/tmp/phone-agent-switch')
const url = 'http://localhost:8101/agent-switch-harness.html'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.PW_EXEC })
const errors = []
const expect = (what, ok) => ok || errors.push(`not so: ${what}`)

async function run(name, steps, { query = '', width = 390, height = 844 } = {}) {
  const page = await browser.newPage({
    ...{ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: 'dark' },
    ...{ hasTouch: true, isMobile: true },
  })
  page.setDefaultTimeout(8_000)
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
  const shot = async (step) => {
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${out}/${name}-${step}.png` })
  }
  const tap = (label) => page.getByRole('button', { name: label }).last().tap()
  try {
    await page.goto(url + query)
    await page.getByTestId('session-model').waitFor()
    await page.evaluate(() => document.fonts.ready)
    await steps({ page, shot, tap })
  } catch (error) {
    errors.push(`${name}: ${error.message}`)
    await shot('error')
  }
  await page.close()
}

const toCodex = async ({ page, shot, tap }) => {
  await shot('1-rest')
  await tap(/^Agent and model/)
  await page.getByTestId('session-switch').waitFor()
  await shot('2-sheet')
  await tap(/^Agent, /)
  await shot('3-agents')
  await tap(/^Codex/)
  // The menu applies a pick once it has slid away.
  await page.getByRole('button', { name: /^Agent, Codex/ }).waitFor()
  await shot('4-picked')
  await tap('Done')
  await page.getByTestId('agent-switch-armed').waitFor()
  await page.locator('textarea').fill('Now add the size limit.')
  await shot('5-armed')
  await tap('Send')
}
const sent = async (at) => {
  await toCodex(at)
  await at.page.getByTestId('agent-switch-switching').waitFor()
  expect('text kept', (await at.page.locator('textarea').inputValue()) !== '')
  await at.shot('6-switching')
}
const refused = async (at) => {
  await toCodex(at)
  await at.page.getByTestId('agent-switch-failed').waitFor()
  await at.shot('6-failed')
}
const itself = async ({ page, shot, tap }) => {
  await tap(/^Agent and model/)
  await page.getByTestId('session-switch').waitFor()
  await tap(/^Model, /)
  await shot('1-models')
}

try {
  await Promise.all([
    run('sent', sent),
    run('refused', refused, { query: '?refuse' }),
    run('small-busy', sent, { query: '?busy', width: 320, height: 568 }),
    run('itself', itself, { query: '?itself' }),
  ])
} finally {
  await browser.close()
}
console.log(errors.length ? errors.join('\n') : `The switch works; screenshots in ${out}`)
process.exit(errors.length ? 1 : 0)
