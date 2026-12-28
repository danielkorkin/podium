/** Screenshots of a task page's shared files notice: bun harness/issue-overlaps-shots.ts <folder>.
 *  CHROME_PATH names a browser when Playwright's own is not installed.
 *  Serve first: bun x vite --config vite.project-github-harness.config.ts */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  await Promise.all(
    ['conflict', 'clean', 'unknown', 'cut'].flatMap((name) =>
      ['dark', 'light'].map(async (theme) => {
        const page = await browser.newPage({ viewport: { width: 1100, height: 340 } })
        page.on('pageerror', (error) => console.log(`${name}: ${error.message}`))
        await page.goto(
          `http://localhost:55664/harness/issue-overlaps.html?case=${name}&theme=${theme}`,
        )
        await page.getByTestId('issue-overlaps').waitFor({ timeout: 30_000 })
        await page.waitForTimeout(500)
        await page.screenshot({ path: `${out}/overlaps-${name}-${theme}.png` })
      }),
    ),
  )
} finally {
  await browser.close()
}
