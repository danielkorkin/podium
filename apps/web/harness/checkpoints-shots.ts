/** `bun harness/checkpoints-shots.ts <output-directory>`, with vite.checkpoints-harness.config.ts running. */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const url = 'http://localhost:55664/harness/checkpoints.html'
// CHROMIUM names a browser when the one this Playwright wants is not installed.
const executablePath = process.env.CHROMIUM
const browser = await chromium.launch(executablePath ? { executablePath } : {})
try {
  const errors: string[] = []
  const scene = async (query: string, width = 360) => {
    const page = await browser.newPage({ viewport: { width, height: 760 }, deviceScaleFactor: 2 })
    page.setDefaultTimeout(10_000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${url}?${query}`)
    await page.getByText('Checkpoints', { exact: true }).waitFor({ timeout: 60_000 })
    return page
  }
  const shot = (page: Awaited<ReturnType<typeof scene>>, name: string) =>
    page.screenshot({ path: `${out}/checkpoints-${name}.png` })
  const unfold = async (page: Awaited<ReturnType<typeof scene>>, nth: number) => {
    await page.locator('[data-testid=checkpoints] button[aria-expanded]').nth(nth).click()
    await page.getByText('Restoring would change').waitFor()
  }

  const list = await scene('scene=list')
  await unfold(list, 1)
  await shot(list, 'unfolded')

  const all = await scene('scene=list', 720)
  await unfold(all, 2)
  await all.getByRole('button', { name: 'Restore all files' }).click()
  await all.getByTestId('restore-deletes').waitFor()
  await all.waitForTimeout(300)
  await shot(all, 'restore-all')
  await all.getByRole('button', { name: 'Restore all', exact: true }).click()
  await all.getByRole('button', { name: 'Undo' }).waitFor()
  await all.waitForTimeout(300)
  await shot(all, 'restored')

  const shared = await scene('scene=shared')
  await unfold(shared, 0)
  await shot(shared, 'shared')

  const working = await scene('scene=working', 720)
  await working.getByText('src/cart/total.ts').first().hover()
  await working.getByRole('button', { name: 'Discard changes to src/cart/total.ts' }).click()
  await working.getByText('An agent is in the middle').waitFor()
  await working.waitForTimeout(300)
  await shot(working, 'discard-working')

  const light = await scene('scene=list&theme=light')
  await unfold(light, 0)
  await shot(light, 'light')
  await shot(await scene('scene=empty'), 'empty')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('checkpoint screenshots saved')
} finally {
  await browser.close()
}
