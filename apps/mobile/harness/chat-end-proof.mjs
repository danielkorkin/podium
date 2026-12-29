/**
 * Nothing that floats over a phone chat may cover the last button in it (POD-131). Builds the
 * chat-end harness, opens it at iPhone 13 size and taps that button:
 *   bun apps/mobile/harness/chat-end-proof.mjs [screenshot dir]
 * PW_EXEC names another Chromium than Playwright's own.
 */
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from '@playwright/test'

const mobile = fileURLToPath(new URL('../', import.meta.url))
const shots = process.argv[2]
if (shots) await mkdir(shots, { recursive: true })
const dist = await mkdtemp(join(tmpdir(), 'chat-end-'))
const vite = join(
  dirname(createRequire(join(mobile, '../web/package.json')).resolve('vite/package.json')),
  'bin/vite.js',
)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname))
  try {
    const body = await readFile(join(dist, path))
    response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' })
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
})
const failures = []
let browser
try {
  const built = spawnSync(
    process.execPath,
    [vite, 'build', mobile, '--config', join(mobile, 'vite.chat-end.config.ts')].concat([
      '--outDir',
      dist,
      '--emptyOutDir',
      '--logLevel',
      'error',
    ]),
    { stdio: 'inherit' },
  )
  if (built.status !== 0) throw new Error('The harness did not build')
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${server.address().port}/chat-end-harness.html`
  browser = await chromium.launch(
    process.env.PW_EXEC ? { executablePath: process.env.PW_EXEC } : {},
  )
  const { defaultBrowserType: _, ...iphone } = devices['iPhone 13']

  async function check(screen, card) {
    const name = `${screen}-${card}`
    const page = await browser.newPage({ ...iphone, colorScheme: 'dark' })
    const must = (ok, what) => {
      if (!ok) failures.push(`${name}: ${what}`)
    }
    page.on('pageerror', (error) => failures.push(`${name}: ${error.message}`))
    try {
      await page.goto(`${origin}?card=${card}&screen=${screen}`)
      const last = page.getByRole('button', {
        name: card === 'limit' ? 'Cancel' : 'Merge',
        exact: true,
      })
      await last.waitFor({ timeout: 20_000 })
      await page.evaluate(() => document.fonts.ready)
      const band = page.getByTestId('pending-interaction')
      const toEnd = async () => {
        await page.getByTestId('transcript-scroller').evaluate((feed) => {
          feed.scrollTop = feed.scrollHeight
        })
        await page.waitForTimeout(400)
      }
      const clear = async (when) => {
        const [button, layer] = await Promise.all([
          last.boundingBox(),
          page.getByTestId('conversation-composer-layer').boundingBox(),
        ])
        const over = Math.round(button.y + button.height - layer.y)
        must(over <= 0, `${when}, the layer covers ${over}px of the last button`)
      }
      await toEnd()
      await clear('at the end')
      if (shots) await page.screenshot({ path: join(shots, `chat-end-${name}.png`) })
      if (card === 'limit') {
        must((await band.count()) === 0, 'the bar points to a card that is on the screen')
        await page.mouse.move(195, 300)
        await page.mouse.wheel(0, -900)
        await band.waitFor({ timeout: 3_000 }).catch(() => {})
        const words = (await band.count()) ? await band.innerText() : ''
        must(words.startsWith('Session blocked\n'), `scrolled away, the bar says "${words}"`)
        if (shots) await page.screenshot({ path: join(shots, `chat-end-${name}-away.png`) })
      }
      await page.locator('textarea').fill('1\n2\n3\n4\n5\n6')
      await page.waitForTimeout(400)
      await toEnd()
      await clear('with six lines typed')
      await page.locator('textarea').fill('')
      await page.waitForTimeout(400)
      await toEnd()
      // Playwright taps the middle of the button, and refuses when something else is there.
      await last
        .tap({ timeout: 3_000 })
        .catch(() => must(false, 'the last button cannot be tapped'))
      if (card === 'limit') {
        await page.waitForTimeout(300)
        const sent = await page.evaluate(() => window.__chosen.map((input) => input.choice.kind))
        must(sent.join() === 'cancel-wait', `the tap sent [${sent}]`)
      }
    } catch (error) {
      must(false, error.message)
    } finally {
      await page.close()
    }
  }
  for (const card of ['limit', 'approval', 'question', 'error'])
    await Promise.all(['mission', 'session'].map((screen) => check(screen, card)))
} finally {
  await browser?.close()
  server.close()
  await rm(dist, { recursive: true, force: true })
}
if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log('The last button of the chat can be pressed: 4 cards on 2 screens at iPhone 13 size.')
