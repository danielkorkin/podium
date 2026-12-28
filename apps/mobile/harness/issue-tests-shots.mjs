/** Photographs a task's test results at phone size, one state each. */
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const out = resolve(process.argv[2] ?? '/tmp/phone-issue-tests')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.PW_EXEC })
const errors = []
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 480 },
    deviceScaleFactor: 2,
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  for (const state of ['passed', 'failed', 'changed', 'none-ran', 'not-run']) {
    await page.goto(`http://localhost:8101/issue-tests-harness.html?state=${state}`)
    await page.getByTestId('issue-tests-badge').waitFor({ timeout: 40_000 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: `${out}/phone-tests-${state}.png` })
  }
} finally {
  await browser.close()
}
if (errors.length) throw new Error(errors.join('\n'))
