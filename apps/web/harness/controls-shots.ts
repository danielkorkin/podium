/**
 * Pictures and keyboard checks of the shared controls (POD-210), both themes.
 * Start `vite.harness.config.ts`, then from apps/web:
 *   bun harness/controls-shots.ts <output-directory>
 * PODIUM_CHROMIUM_PATH names another browser build when the pinned one is missing.
 *
 * It fails on a page error, a control smaller than 24px, or a context menu the
 * keyboard cannot use.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from '@playwright/test'

const out = process.argv[2] ?? 'controls-shots'
const base = process.env.CONTROLS_URL ?? 'http://127.0.0.1:55599/harness/controls.html'
mkdirSync(out, { recursive: true })
const problems: string[] = []
const check = (what: string, ok: boolean): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) problems.push(what)
}

/** Hold the pseudo-states the page asks for, through the browser's own debugger. */
async function force(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
  const ids = async (selector: string, nodeId = root.nodeId) =>
    (await cdp.send('DOM.querySelectorAll', { nodeId, selector })).nodeIds
  for (const cell of await ids('[data-force]')) {
    const { attributes } = await cdp.send('DOM.getAttributes', { nodeId: cell })
    const states = attributes[attributes.indexOf('data-force') + 1]?.split(' ') ?? []
    const row = attributes.includes('data-force-row')
    const targets = await ids(
      row
        ? '[data-slot="list-row"], [data-slot="list-row"] > button'
        : 'button, input:not([aria-hidden]), textarea, [role="switch"], [role="checkbox"], [role="radio"]',
      cell,
    )
    for (const nodeId of targets)
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states })
  }
}

const browser = await chromium.launch({ executablePath: process.env.PODIUM_CHROMIUM_PATH })
try {
  const shoot = async (theme: 'dark' | 'light'): Promise<void> => {
    const page = await browser.newPage({
      viewport: { width: 1120, height: 1900 },
      deviceScaleFactor: 2,
    })
    page.setDefaultTimeout(8_000)
    page.on('pageerror', (error) => {
      console.log(`FAIL ${theme}: ${error}`)
      problems.push(`${theme}: ${error}`)
    })
    const open = (scene: string) => page.goto(`${base}?theme=${theme}&scene=${scene}`)

    await open('all')
    await page.locator('[data-panel="Overlays"]').waitFor()
    await page.waitForTimeout(600)
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('main button, main [role="switch"]')]
        .map((element) => {
          const box = element.getBoundingClientRect()
          // Small marks widen their target with an ::after; count it.
          const after = getComputedStyle(element, '::after')
          const grow = (side: string) => Math.max(0, -Number.parseFloat(side) || 0)
          return {
            name: element.getAttribute('aria-label') ?? element.textContent,
            w: box.width + grow(after.left) + grow(after.right),
            h: box.height + grow(after.top) + grow(after.bottom),
          }
        })
        .filter(({ w, h }) => Math.round(w) < 24 || Math.round(h) < 24),
    )
    check(`${theme}: every target is at least 24px ${JSON.stringify(small)}`, small.length === 0)
    await force(page)
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(out, `controls-${theme}.png`), fullPage: true })

    await page.setViewportSize({ width: 760, height: 460 })
    for (const scene of [
      'menu',
      'context',
      'select',
      'combobox',
      'combobox-empty',
      'combobox-loading',
      'combobox-no-match',
      'combobox-error',
      'dialog',
      'alert',
      'toast',
    ]) {
      await open(scene)
      await page.waitForTimeout(500)
      if (scene === 'toast') {
        // Pointing at the stack spreads it.
        await page.locator('[data-sonner-toast]').first().hover()
        await page.waitForTimeout(400)
      }
      await page.screenshot({ path: join(out, `${scene}-${theme}.png`) })
    }

    await open('none')
    const search = page.getByRole('button', { name: 'Search' })
    await search.hover()
    await page.locator('[data-slot="tooltip-content"]').waitFor()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(out, `hint-${theme}.png`) })
    await page.mouse.move(700, 440)

    // The keyboard does not care about the theme; once is enough.
    if (theme === 'light') return page.close()
    const target = page.getByTestId('context-target')
    const menu = page.getByRole('menu', { name: 'Task actions' })
    const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
    const picked = () => page.getByTestId('picked').textContent()

    await target.focus()
    await target.click({ button: 'right' })
    await menu.waitFor()
    await page.waitForTimeout(100)
    check('right-click leaves the menu open', await menu.isVisible())
    await menu.hover()
    await page.mouse.move(700, 440, { steps: 4 })
    await page.waitForTimeout(400)
    check('the pointer may leave the menu', await menu.isVisible())
    check('the menu holds focus', await menu.evaluate((m) => m.contains(document.activeElement)))
    await page.keyboard.press('ArrowDown')
    check(`Down reaches the first row (${await focused()})`, (await focused()) === 'Rename')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    check(`Down reaches the submenu (${await focused()})`, (await focused()) === 'Snooze')
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(150)
    check(`Right opens it (${await focused()})`, (await focused()) === 'For 1 hour')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(150)
    check(`Left closes it (${await focused()})`, (await focused()) === 'Snooze')
    await page.keyboard.press('ArrowDown')
    check(
      `a disabled row can be reached and says why (${await focused()})`,
      (await focused()).includes('mid-turn'),
    )
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    await page.waitForTimeout(50)
    check(`Escape returns focus (${await focused()})`, (await focused()) === 'Right-click me')

    await target.click({ button: 'right' })
    await menu.waitFor()
    await page.keyboard.type('ar')
    await page.keyboard.press('Enter')
    await menu.waitFor({ state: 'detached' })
    check(
      `typing finds a row and Enter picks it (${await picked()})`,
      (await picked()) === 'Picked: Archive',
    )

    await target.click({ button: 'right' })
    await menu.waitFor()
    await page.mouse.click(700, 440)
    await menu.waitFor({ state: 'detached' })
    check('an outside press closes it', true)

    const combobox = page.getByRole('combobox', { name: 'Choose a task' })
    const box = page.getByRole('combobox', { name: 'Search tasks' })
    await page.keyboard.press('Escape')
    await combobox.focus()
    await page.keyboard.press('ArrowDown')
    await box.waitFor()
    await page.keyboard.type('gloss')
    check('typing narrows the list', (await page.getByRole('option').count()) === 2)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await box.waitFor({ state: 'detached' })
    const chosen = (await combobox.textContent()) ?? ''
    check(`Down and Enter pick the second match (${chosen})`, chosen.includes('LAN-8'))
    await page.keyboard.press('Enter')
    await box.waitFor()
    await page.keyboard.press('Escape')
    await box.waitFor({ state: 'detached' })
    check(
      'Escape closes it and returns focus',
      await combobox.evaluate((element) => element === document.activeElement),
    )
    await page.close()
  }
  await Promise.all([shoot('dark'), shoot('light')])
} finally {
  await browser.close()
}
if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
