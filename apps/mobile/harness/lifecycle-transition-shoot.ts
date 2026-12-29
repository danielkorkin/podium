/**
 * Captures the phone lifecycle transition harness (POD-7680). Start it first, from apps/mobile:
 *   bun --bun x vite --config vite.lifecycle-transition.config.ts
 * then `bun harness/lifecycle-transition-shoot.ts <outDir>`.
 */
import { readdirSync } from 'node:fs'
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '.'
const cache = `${process.env.HOME}/.cache/ms-playwright`
const shell = readdirSync(cache)
  .filter((name) => name.startsWith('chromium_headless_shell-'))
  .sort()
  .at(-1)
const browser = await chromium.launch({
  executablePath: `${cache}/${shell}/chrome-headless-shell-linux64/chrome-headless-shell`,
})
const errors: string[] = []
const scenes = {
  waiting: 'lifecycle-transition',
  timeout: 'lifecycle-refused',
  'failed-start': 'exited-notice',
  'failed-start-pane': 'lifecycle-pane',
}
for (const [scene, testId] of Object.entries(scenes)) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 260 },
    deviceScaleFactor: 2,
  })
  page.on('pageerror', (error) => errors.push(`${scene}: ${error.message}`))
  await page.goto(`http://localhost:8093/lifecycle-transition-harness.html?scene=${scene}`)
  try {
    await page.getByTestId(testId).waitFor({ timeout: 15_000 })
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}/phone-resume-${scene}.png` })
  } catch (error) {
    errors.push(`${scene}: ${error instanceof Error ? error.message.split('\n')[0] : error}`)
  }
  await page.close()
}
await browser.close()
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
console.log(`wrote ${Object.keys(scenes).length} shots to ${out}`)
