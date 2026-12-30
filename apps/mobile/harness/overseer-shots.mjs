/** Capture the Overseer's phone screen in every state, light and dark (POD-166). Serve
 *  vite.overseer-harness.config.ts first, then pass the output directory. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const out = process.argv[2]
if (!out) throw new Error('Pass the screenshot output directory')
await mkdir(out, { recursive: true })
const button = (page, name) => page.getByRole('button', { name })
/** name: scene, viewport height, what to press first. */
const shots = [
  ['row', 'row', 420],
  ['present', 'present', 1180],
  ['leaving', 'leaving', 1000],
  ['leaving-choice', 'leaving', 844, (page) => button(page, /^Plans/).click()],
  ['leaving-end', 'leaving', 844, (page) => button(page, /^End away mode/).click()],
  ['leaving-none', 'leaving&none', 1000],
  ['away', 'away', 1180],
  ['terminal', 'terminal', 844],
  ['blocked', 'blocked', 844],
  [
    'answer',
    'blocked',
    844,
    (page) => page.getByRole('radio', { name: 'Keep read access for 7 days' }).click(),
  ],
  [
    'answer-refused',
    'blocked&refused',
    900,
    async (page) => {
      await page.getByRole('radio', { name: 'Lock right away' }).click()
      await button(page, 'Send answer').click()
      await page.getByRole('alert').waitFor()
    },
  ],
  [
    'answer-sent',
    'blocked',
    844,
    async (page) => {
      await page.getByRole('radio', { name: 'Lock right away' }).click()
      await button(page, 'Send answer').click()
      await page.getByText('Answer sent.').waitFor()
    },
  ],
  ['settled', 'settled', 844],
  ['starting', 'starting', 844],
  ['back', 'back', 1500],
  ['back-log', 'back-log', 1700],
]
const browser = await chromium.launch(
  process.env.PW_EXEC ? { executablePath: process.env.PW_EXEC } : {},
)
const errors = []
try {
  // One page per theme, side by side.
  await Promise.all(
    ['light', 'dark'].map(async (theme) => {
      const page = await browser.newPage({ deviceScaleFactor: 2 })
      page.on('pageerror', (error) => errors.push(`${theme}: ${error}`))
      page.setDefaultTimeout(20_000)
      for (const [name, scene, height, act] of shots) {
        await page.setViewportSize({ width: 390, height })
        await page.goto(`http://localhost:8102/overseer-harness.html?theme=${theme}&scene=${scene}`)
        await page
          .getByText(/Overseer|leaving/)
          .first()
          .waitFor()
        await page.evaluate(() => document.fonts.ready)
        await act?.(page)
        await page.screenshot({ path: join(out, `${name}-${theme}.png`) })
      }
      await page.close()
    }),
  )
} finally {
  await browser.close()
}
if (errors.length) throw new Error(errors.join('\n'))
