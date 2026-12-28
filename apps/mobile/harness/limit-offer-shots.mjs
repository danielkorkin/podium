/** Capture the phone card of a used-up plan: node harness/limit-offer-shots.mjs <outdir>
 *  PW_EXEC names another Chromium than Playwright's own. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const out = process.argv[2]
if (!out) throw new Error('Pass the screenshot output directory')
await mkdir(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_EXEC ? { executablePath: process.env.PW_EXEC } : {},
)
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 700 },
    deviceScaleFactor: 2,
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  for (const scene of ['offer', 'waiting', 'moving', 'continued', 'nowhere', 'refused']) {
    await page.goto(`http://localhost:8095/limit-offer-harness.html?scene=${scene}`)
    await page.getByTestId('limit-offer-card').waitFor({ timeout: 120_000 })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(out, `phone-limit-${scene}.png`), fullPage: true })
  }
  if (errors.length) throw new Error(errors.join('\n'))
} finally {
  await browser.close()
}
