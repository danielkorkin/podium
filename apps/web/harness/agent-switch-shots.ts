/** Screenshots of going on with another agent (POD-127), from the isolated layout harness.
 * Usage, from the repository root: bun apps/web/harness/agent-switch-shots.ts <outDir> */
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'

const out = resolve(process.argv[2] ?? '.')
await mkdir(out, { recursive: true })
const port = 55691
const url = `http://127.0.0.1:${port}/harness/agent-switch.html`
const args = ['run', '--cwd', 'apps/web', 'dev', '--config', 'harness/vite.context-usage.config.ts']
const server = Bun.spawn(
  ['bun', ...args, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  {
    detached: true,
    stdout: Bun.file(`${out}/vite.log`),
    stderr: Bun.file(`${out}/vite-error.log`),
  },
)
const errors: string[] = []
try {
  const deadline = Date.now() + 60_000
  while (
    !(await fetch(url).then(
      (r) => r.ok,
      () => false,
    ))
  ) {
    if (server.exitCode !== null || Date.now() > deadline)
      throw new Error('Layout server did not start')
    await Bun.sleep(150)
  }
  const browser = await chromium.launch({
    headless: true,
    // Playwright's own browser, or one already on this computer.
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 760, height: 520 },
      deviceScaleFactor: 2,
    })
    page.on('pageerror', (error) => errors.push(error.message))
    const shot = async (name: string, query: string) => {
      await page.mouse.move(0, 0)
      await page.goto(`${url}?${query}`)
      await page.getByTestId('session-switch').waitFor({ timeout: 50_000 })
      await page.waitForTimeout(400)
      if (name.startsWith('menu')) {
        await page.getByRole('button', { name: 'Agent', exact: true }).click()
        await page.waitForTimeout(300)
      }
      await page.screenshot({ path: `${out}/${name}.png` })
    }
    await shot('menu', '')
    await shot('menu-dark', 'theme=dark')
    for (const state of ['armed', 'model', 'switching', 'failed', 'continued'])
      await shot(state, `state=${state}`)
    await page.setViewportSize({ width: 360, height: 560 })
    await shot('compact-armed', 'state=armed&compact')
  } finally {
    await browser.close()
  }
} finally {
  process.kill(-server.pid, 'SIGTERM')
}
console.log('page errors', JSON.stringify(errors.slice(0, 5)))
