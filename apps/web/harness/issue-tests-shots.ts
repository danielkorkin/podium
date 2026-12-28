/** Screenshots of a task page's tests: bun harness/issue-tests-shots.ts <folder>.
 *  CHROME_PATH names a browser when Playwright's own is not installed.
 *  Serve first: bun x vite --config vite.project-github-harness.config.ts */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const cases = [
  'not-run',
  'approval',
  'running',
  'passed',
  'stale',
  'failed',
  'incomplete',
  'changed',
  'none-ran',
]
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  for (const theme of ['dark', 'light']) {
    await Promise.all(
      cases.map(async (name) => {
        const page = await browser.newPage({
          viewport: { width: 820, height: name === 'failed' ? 420 : 200 },
        })
        page.on('pageerror', (error) => console.log(`${name}: ${error.message}`))
        await page.goto(
          `http://localhost:55664/harness/issue-tests.html?case=${name}&theme=${theme}`,
        )
        await page.getByTestId('issue-tests').waitFor({ timeout: 30_000 })
        await page.waitForTimeout(500)
        await page.screenshot({ path: `${out}/tests-${name}-${theme}.png` })
        await page.close()
      }),
    )
  }
} finally {
  await browser.close()
}
