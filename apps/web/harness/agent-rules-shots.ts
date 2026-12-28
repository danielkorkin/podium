/** Screenshots of the agent rules (POD-12): bun harness/agent-rules-shots.ts <folder>.
 *  CHROME_PATH names a browser when Playwright's own is not installed.
 *  Serve first: bun x vite --config vite.settings-frame-harness.config.ts */
import { chromium, type Page } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const at = 'http://localhost:55652/harness'
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
async function shot(name: string, width: number, path: string, act: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } })
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (error) => console.log(`${name}: ${error.message}`))
  await page.goto(`${at}/${path}`)
  await act(page)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/agent-rules-${name}.png` })
  await page.close()
}
const list = async (page: Page) => {
  await page.getByRole('heading', { name: 'Agent rules' }).scrollIntoViewIfNeeded()
  await page.getByRole('heading', { name: 'Written rules' }).scrollIntoViewIfNeeded()
}
try {
  const shots = ['dark', 'light'].flatMap((theme) => {
    const settings = `settings-frame.html?rules&populated&page=agents&theme=${theme}`
    return [
      shot(`settings-${theme}`, 1180, settings, list),
      shot(`editor-${theme}`, 1180, settings, async (page) => {
        await page.getByRole('button', { name: /^Edit: Label docs/ }).click()
        const project = page.getByRole('checkbox', { name: 'Podium' })
        const before = await project.isChecked()
        await project.click()
        if ((await project.isChecked()) === before) throw new Error('the project did not toggle')
      }),
      shot(
        `task-${theme}`,
        420,
        `agent-rules.html?rules&populated&theme=${theme}`,
        async (page) => {
          await page.getByTestId('agent-route').first().waitFor()
        },
      ),
    ]
  })
  await Promise.all([
    ...shots,
    shot('settings-phone', 390, 'settings-frame.html?rules&populated&page=agents', list),
  ])
} finally {
  await browser.close()
}
