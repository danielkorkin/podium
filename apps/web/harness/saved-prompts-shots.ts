// Drives and screenshots Settings → Saved prompts (POD-15). Start the harness first with
// `bun --bun x vite --config vite.saved-prompts-harness.config.ts` from apps/web.
// Usage: CHROMIUM=<headless shell> bun harness/saved-prompts-shots.ts <outDir>
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '.'
const browser = await chromium.launch(
  process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {},
)
const open = async (query: string, width = 1100) => {
  const page = await browser.newPage({ viewport: { width, height: 760 } })
  page.on('pageerror', (error) => {
    console.error(`${query}: ${error.message}`)
    process.exitCode = 1
  })
  await page.goto(`http://localhost:55642/harness/saved-prompts.html?${query}`)
  await page.getByRole('button', { name: 'New prompt' }).waitFor({ timeout: 30_000 })
  page.setDefaultTimeout(5_000)
  return page
}
const page = await open('')
await page.screenshot({ path: `${out}/s1-list.png` })
await page.getByRole('button', { name: 'New prompt' }).click()
await page.screenshot({ path: `${out}/s2-new.png` })
await page.getByRole('button', { name: 'Project', exact: true }).click()
// The pressed look fades in.
await page.waitForTimeout(400)
if (
  (await page
    .getByRole('button', { name: 'Project', exact: true })
    .getAttribute('aria-pressed')) !== 'true'
)
  throw new Error('Project is not chosen')
await page.screenshot({ path: `${out}/s3-new-project.png` })
await page.getByRole('button', { name: 'Cancel' }).click()
await page.getByRole('button', { name: 'Edit Release notes' }).click()
await page.getByRole('textbox', { name: 'Text' }).fill('Write short release notes.')
await page.getByRole('button', { name: 'Save', exact: true }).click()
await page.getByRole('region', { name: 'The newer version' }).waitFor()
await page.getByRole('button', { name: 'Use the newer one' }).scrollIntoViewIfNeeded()
await page.screenshot({ path: `${out}/s4-someone-saved-first.png` })
const light = await open('theme=light&empty', 420)
await light.screenshot({ path: `${out}/s5-empty-narrow-light.png` })
await browser.close()
