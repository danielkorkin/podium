/** Screenshots of the project GitHub sheet: bun harness/project-github-shots.ts <folder>.
 *  CHROME_PATH names a browser when Playwright's own is not installed.
 *  Serve first: bun x vite --config vite.project-github-harness.config.ts */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const only = process.argv[3]
const wide = { width: 1280, height: 860 }
const phone = { width: 390, height: 800 }
const cases: [name: string, query: string, size?: typeof wide, click?: string][] = [
  ['pulls', 'tab=pulls'],
  ['pull', 'tab=pulls&item=128'],
  ['changes', 'tab=pulls&item=128', wide, 'View changes'],
  ['issues', 'tab=issues'],
  ['issue', 'tab=issues&item=131'],
  ['issue-task', 'tab=issues&item=97'],
  ['branches', 'tab=branches'],
  ['branches-remote', 'tab=branches', wide, 'remote branches'],
  ['branches-only', 'origin=none'],
  ['logged-out', 'gate=logged-out'],
  ['missing', 'gate=missing'],
  ['failed', 'gate=failed'],
  ['waiting', 'gate=waiting'],
  ['narrow-pulls', 'tab=pulls', phone],
  ['narrow-pull', 'tab=pulls&item=128', phone],
  ['narrow-changes', 'tab=pulls&item=128', phone, 'View changes'],
  ['narrow-branches', 'tab=branches', phone],
]
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  const errors: string[] = []
  const report = (text: string) => {
    errors.push(text)
    console.log(text)
  }
  for (const theme of ['dark', 'light'])
    for (const [name, query, viewport = wide, click] of cases) {
      if (only && !name.includes(only)) continue
      const page = await browser.newPage({ viewport })
      page.on('pageerror', (error) => report(`${name}: ${error.message}`))
      page.on('console', (line) => {
        if (line.type() === 'error') report(`${name}: ${line.text()}`)
      })
      await page.goto(`http://localhost:55664/harness/project-github.html?${query}&theme=${theme}`)
      await page.getByRole('dialog').waitFor({ timeout: 30_000 })
      if (click) await page.getByText(click).first().click()
      await page.mouse.move(2, 2)
      await page.waitForTimeout(700)
      await page.screenshot({ path: `${out}/${name}-${theme}.png` })
      await page.close()
    }
  console.log(errors.length ? `${errors.length} page errors.` : 'No page errors.')
} finally {
  await browser.close()
}
