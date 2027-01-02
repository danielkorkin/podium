/** Mentions in the New task box (POD-280), driven by real keys: bun harness/new-task-mentions-shots.ts <folder>.
 *  Serve first: bun x vite --config vite.settings-frame-harness.config.ts */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
const url = 'http://localhost:55652/harness/new-task-rules.html?populated&mentions'
async function run(theme: string, width: number): Promise<void> {
  const name = `${theme}-${width}`
  const page = await browser.newPage({ viewport: { width, height: 680 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(8_000)
  page.on('pageerror', (error) => console.log(`${name}: ERROR ${error.message}`))
  page.on(
    'console',
    (m) => m.type() === 'error' && console.log(`${name}: ${m.text().slice(0, 300)}`),
  )
  const shot = async (step: string) => {
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${out}/mentions-${name}-${step}.png` })
  }
  await page.goto(`${url}&theme=${theme}`)
  const box = page.getByLabel('What do you want to work on?')
  const menu = page.getByTestId('mention-menu')
  const agent = page.getByRole('button', { name: 'Agent', exact: true })
  await box.click()
  await page.keyboard.type('Build the **Kelvra vs. the rest** comparison page: design with @')
  await menu.waitFor()
  await shot('1-menu')
  await page.keyboard.type('opus')
  await page.keyboard.press('Enter')
  await shot('2-levels')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  console.log(name, 'agent after Opus:', await agent.textContent())
  await page.keyboard.type(', then have @sol max')
  await page.keyboard.press('Enter')
  await page.keyboard.type('check every claim. Follow @layout')
  await menu.waitFor()
  await shot('3-tasks')
  await page.keyboard.press('Enter')
  await page.keyboard.type('and ask POD-42-A on @inbox-read')
  await page.keyboard.press('Enter')
  await page.keyboard.type('. It is @p1')
  await page.keyboard.press('Enter')
  await shot('4-written')
  console.log(name, 'reads:', JSON.stringify(await box.innerText()))
  const sol = box.locator('.mention-chip', { hasText: 'Sol' })
  await sol.click()
  await menu.waitFor()
  await shot('5-chip')
  await menu.getByText('Run this task with it').click()
  console.log(name, 'agent after Sol:', await agent.textContent())
  await shot('6-switched')
  for (const key of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z']) await page.keyboard.press(key)
  const draft = await page.evaluate(
    () => Object.entries(localStorage).find(([key]) => /draft/i.test(key))?.[1],
  )
  console.log(name, 'draft:', draft && JSON.parse(draft).title)
  if (width > 600 && draft) {
    await page.goto(`${url}&theme=${theme}&message=${encodeURIComponent(JSON.parse(draft).title)}`)
    await page.locator('.mention-chip').first().waitFor()
    await shot('7-message')
  }
  await page.close()
}
try {
  await Promise.all([run('light', 1000), run('dark', 1000), run('light', 390)])
} finally {
  await browser.close()
}
