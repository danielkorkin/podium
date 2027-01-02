/** Screenshots of agent rules in the New task box (POD-59): bun harness/new-task-rules-shots.ts <folder>.
 *  Serve first: bun x vite --config vite.settings-frame-harness.config.ts */
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp'
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  for (const [name, theme, width, prompt, pick] of [
    ['rule-dark', 'dark', 900, 'Write the database schema for invoices', false],
    ['written-light', 'light', 900, 'Reword the empty inbox', false],
    ['picked-dark', 'dark', 900, 'Reword the empty inbox', true],
    ['written-phone', 'dark', 390, 'Reword the empty inbox', false],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height: 620 } })
    page.setDefaultTimeout(6_000)
    page.on('pageerror', (error) => console.log(`${name}: ${error.message}`))
    await page.goto(
      `http://localhost:55652/harness/new-task-rules.html?rules&populated&theme=${theme}`,
    )
    await page.getByRole('textbox').fill(prompt)
    if (pick) {
      await page.getByRole('button', { name: 'Agent', exact: true }).click()
      await page.getByRole('menuitem').first().click()
    }
    await page.getByTestId('cold-start-rules').waitFor()
    console.log(name, await page.getByTestId('cold-start-rules').textContent())
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}/new-task-${name}.png` })
    await page.close()
  }
  // `/secret` (POD-132): held until Start; the text gets a marker.
  for (const [name, theme, width] of [
    ['secret-dark', 'dark', 900],
    ['secret-phone-light', 'light', 390],
  ] as const) {
    const FAKE = 'sk-FAKE-harness-secret'
    const page = await browser.newPage({ viewport: { width, height: 620 } })
    page.setDefaultTimeout(6_000)
    page.on('pageerror', (error) => console.log(`${name}: ${error.message}`))
    await page.goto(`http://localhost:55652/harness/new-task-rules.html?populated&theme=${theme}`)
    const box = page.getByLabel('What do you want to work on?')
    await box.click()
    await page.keyboard.type(`Deploy with /secret ${FAKE}`)
    await page.getByLabel('Name').fill('stripe key')
    await page.screenshot({ path: `${out}/new-task-${name}-form.png` })
    console.log(name, 'form open, box:', JSON.stringify(await box.innerText()))
    await page.keyboard.press('Enter')
    await page
      .getByRole('dialog', { name: 'Give the agent a secret' })
      .waitFor({ state: 'detached' })
    console.log(name, 'added, box:', JSON.stringify(await box.innerText()))
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}/new-task-${name}-added.png` })
    await page.close()
  }
} finally {
  await browser.close()
}
