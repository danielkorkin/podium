import { expect, type Page, test } from '@playwright/test'
import { openApp } from './_harness'

/**
 * A TERMINAL THAT FINISHES LOADING LEAVES THE OPEN MENU ALONE (POD-144). WebKit closes a menu
 * that loses the focus in the milliseconds it opens in; every browser sends the arrow keys to
 * the terminal. Only a real browser shows either.
 */

/** Holds what the server answers once a terminal has asked to attach: it is ready on release. */
async function holdTerminal(page: Page) {
  let held: (() => void)[] | undefined
  let holding = false
  await page.routeWebSocket(/\/client(?:\?|$)/, (socket) => {
    const server = socket.connectToServer()
    socket.onMessage((message) => {
      if (holding && typeof message === 'string' && JSON.parse(message).type === 'attach')
        held ??= []
      server.send(message)
    })
    server.onMessage((message) => {
      if (held) held.push(() => socket.send(message))
      else socket.send(message)
    })
  })
  return {
    /** Load the page again and stop where the terminal has asked and has no answer. */
    async reload() {
      holding = true
      held = undefined
      await page.reload()
      await expect.poll(() => held !== undefined, { timeout: 30_000 }).toBe(true)
      await expect(plus(page)).toBeVisible()
    },
    release() {
      holding = false
      const messages = held ?? []
      held = undefined
      for (const send of messages) send()
    },
  }
}

const plus = (page: Page) => page.locator('button[aria-label="New panel"]:visible').first()
const menu = (page: Page) => page.getByRole('menu')
const terminalHasFocus = (page: Page) =>
  page.evaluate(() => document.activeElement?.matches('.xterm-helper-textarea') ?? false)

test('a terminal that gets ready takes the keyboard only after the menu closes', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'the desktop panel bar')
  test.setTimeout(180_000)
  const terminal = await holdTerminal(page)
  await openApp(page)
  await expect.poll(() => terminalHasFocus(page), { timeout: 30_000 }).toBe(true)

  // With no menu it takes the keyboard, as before.
  await terminal.reload()
  expect(await terminalHasFocus(page)).toBe(false)
  terminal.release()
  await expect.poll(() => terminalHasFocus(page)).toBe(true)

  // With the menu open the arrow keys stay in the menu, and it gets the keyboard afterwards.
  await terminal.reload()
  await plus(page).click()
  await expect(menu(page)).toBeVisible()
  terminal.release()
  await page.waitForTimeout(500)
  expect.soft(await terminalHasFocus(page), 'terminal focused under the menu').toBe(false)
  await page.keyboard.press('ArrowDown')
  await expect.soft(menu(page).locator('[role="menuitem"]:focus')).toHaveCount(1)
  await menu(page).press('Escape')
  await expect.soft(menu(page)).toHaveCount(0)
  await expect
    .configure({ soft: true })
    .poll(() => terminalHasFocus(page))
    .toBe(true)

  // It gets ready close to the press that opens the menu. The answer crosses a socket, so this does
  // not hit the exact milliseconds in which WebKit closed it; terminal-focus.test.ts does.
  for (let round = 0; round < 6; round++) {
    await terminal.reload()
    await plus(page).hover()
    await page.mouse.down()
    terminal.release()
    await page.mouse.up()
    await page.waitForTimeout(500)
    expect.soft(await menu(page).isVisible(), `menu open, round ${round}`).toBe(true)
    expect.soft(await terminalHasFocus(page), `terminal focused, round ${round}`).toBe(false)
  }
})
