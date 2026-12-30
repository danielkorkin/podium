// bun harness/overseer-shots.ts <outDir>   (HARNESS_URL, default http://localhost:55665)
// CHROME_PATH names a browser when Playwright's own is not installed.
// The Overseer's page in every state, its row, its settings and the approval popup, light and dark.
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp/overseer-shots'
const base = process.env.HARNESS_URL ?? 'http://localhost:55665'
const SHOTS: readonly (readonly [name: string, path: string, width: number, height: number])[] = [
  ...['present', 'leaving', 'away', 'blocked', 'terminal', 'starting', 'back'].map(
    (scene) => [scene, `overseer.html?scene=${scene}`, 1140, 860] as const,
  ),
  ['back-log', 'overseer.html?scene=back&log', 1140, 860],
  ['blocked-narrow', 'overseer.html?scene=blocked', 700, 860],
  ['blocked-narrow-scrolled', 'overseer.html?scene=blocked', 700, 860],
  ['back-narrow-scrolled', 'overseer.html?scene=back', 700, 860],
  ['leaving-none', 'overseer.html?scene=leaving&none', 1140, 860],
  ['row', 'overseer.html?scene=row', 300, 140],
  ['bell', 'overseer.html?scene=bell', 480, 420],
  ['trigger-events', 'overseer.html?scene=triggers', 760, 720],
  ['trigger-time', 'overseer.html?scene=triggers', 760, 720],
  ['approval', 'overseer.html?scene=approval', 480, 420],
  ['settings', 'settings-frame.html?page=overseer', 1140, 1500],
]
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
const problems: string[] = []
const shoot = async (theme: string, [name, path, width, height]: (typeof SHOTS)[number]) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1.5 })
  page.on('pageerror', (error) => problems.push(`${name}-${theme}: ${error.message}`))
  await page.goto(`${base}/harness/${path}&theme=${theme}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('#root main, .overseer-approved', {
    timeout: name === SHOTS[0]?.[0] ? 60_000 : 20_000,
  })
  await page.waitForTimeout(500)
  if (name === 'bell') {
    await page.getByTestId('notice-tray').click()
    await page.waitForTimeout(300)
  }
  if (name.startsWith('trigger-')) {
    await page.getByRole('button', { name: 'New trigger' }).click()
    await page.getByRole('combobox', { name: 'When this happens' }).click()
    if (name === 'trigger-time') await page.getByRole('option', { name: /One time comes/ }).click()
    await page.waitForTimeout(300)
  }
  if (name.endsWith('-scrolled'))
    await page.evaluate(() => document.querySelector('.overseer-columns')?.scrollTo(0, 9999))
  await page.screenshot({ path: `${out}/${name}-${theme}.png` })
  await page.close()
}
// The first page warms the server; the rest go three at a time.
const queue = ['light', 'dark'].flatMap((theme) => SHOTS.map((shot) => [theme, shot] as const))
const first = queue.shift()
if (first) await shoot(...first)
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await shoot(...next)
  }),
)
await browser.close()
for (const problem of problems) console.error(problem)
console.log(`shots in ${out}`)
if (problems.length > 0) process.exit(1)
