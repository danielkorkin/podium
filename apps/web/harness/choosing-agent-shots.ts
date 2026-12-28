/** Screenshots of a session pane while my rules choose its agent (POD-59) or it waits
 *  for project setup (POD-18), from the repository
 *  root: bun apps/web/harness/choosing-agent-shots.ts <folder> */
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const out = process.argv[2] ?? '/tmp'
const server = await createServer({
  configFile: 'apps/web/vite.harness.config.ts',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
await server.listen()
const address = server.httpServer?.address()
if (!address || typeof address === 'string') throw new Error('Missing harness address')
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
)
try {
  for (const mode of ['cli', 'chat'])
    for (const stage of ['choosing-agent', 'starting', 'setup']) {
      const page = await browser.newPage({ viewport: { width: 900, height: 620 } })
      page.on('pageerror', (error) => console.log(`${mode} ${stage}: ${error.message}`))
      await page.goto(
        `http://127.0.0.1:${address.port}/harness/terminal-first-frame.html?mode=${mode}&stage=${stage}`,
      )
      // The app gives the pane a full-height column; this harness's frame does not.
      await page.addStyleTag({ content: 'section { display: flex; flex-direction: column }' })
      const section = page.locator('section')
      await section.getByRole('status').or(section.getByTestId('chat-surface')).first().waitFor()
      await page.waitForTimeout(800)
      console.log(mode, stage, JSON.stringify(await section.innerText()))
      await section.screenshot({ path: `${out}/pane-${mode}-${stage}.png` })
      await page.close()
    }
} finally {
  await browser.close()
  await server.close()
}
