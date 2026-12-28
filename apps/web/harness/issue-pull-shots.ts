/** Screenshots of a task page's pull request: bun harness/issue-pull-shots.ts <folder>.
 *  CHROME_PATH names a browser when Playwright's own is not installed.
 *  Serve first: bun x vite --config vite.project-github-harness.config.ts */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const wide = { width: 1280, height: 1000 }
const phone = { width: 390, height: 1000 }
const cases: [name: string, query: string, size?: typeof wide][] = [
  ['open', ''],
  ['try', 'fix=try'],
  ['stopped', 'fix=tries'],
  ['offline', 'fix=on&gate=offline'],
  ['finished', 'finished'],
  ['narrow', '', phone],
]
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  for (const theme of ['dark', 'light'])
    for (const [name, query, viewport = wide] of cases) {
      const page = await browser.newPage({ viewport })
      page.on('pageerror', (error) => console.log(`${name}: ${error.message}`))
      page.on('console', (line) => {
        if (line.type() === 'error') console.log(`${name}: ${line.text()}`)
      })
      await page.goto(`http://localhost:55664/harness/issue-pull.html?${query}&theme=${theme}`)
      await page.getByTestId('issue-pull').waitFor({ timeout: 10_000 })
      if (name === 'open' || name === 'narrow') {
        await page.getByRole('button', { name: 'Log: unit / macos' }).click()
        await page.getByRole('button', { name: 'Send to agent: lint' }).click()
      }
      await page.mouse.move(2, 2)
      await page.waitForTimeout(500)
      await page.screenshot({ path: `${out}/${name}-${theme}.png`, fullPage: true })
      await page.close()
    }
} finally {
  await browser.close()
}
