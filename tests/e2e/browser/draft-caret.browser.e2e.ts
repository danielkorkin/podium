import { writeFileSync } from 'node:fs'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { openHome } from './_harness'

test.skip(({ isMobile }) => isMobile, 'desktop draft entry points')
test.setTimeout(120_000)

/** Click into the middle of a saved draft and type: the draft's own echo must not move the caret
 *  or take the letter back. The field is an editor, not a textarea, since POD-280. */
async function nativeMiddleEdit(page: Page, field: Locator) {
  await field.click()
  const text = 'abcdefghijklmnopqrst'
  await page.keyboard.type(text, { delay: 20 })
  await expect(field).toHaveText(text)
  await page.waitForTimeout(150)
  const point = await field.evaluate((el) => {
    ;(window as any).__caretField = el
    const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
    const range = document.createRange()
    range.setStart(words, 0)
    range.setEnd(words, 5)
    const box = range.getBoundingClientRect()
    return { x: box.right, y: box.top + box.height / 2 }
  })
  await page.mouse.click(point.x, point.y)
  const read = () =>
    field.evaluate((el) => {
      const selection = getSelection()!
      // The caret as an offset into the field's text, whichever node holds it.
      const before = document.createRange()
      before.selectNodeContents(el)
      before.setEnd(selection.focusNode!, selection.focusOffset)
      return {
        value: el.textContent ?? '',
        caret: before.toString().length,
        collapsed: selection.isCollapsed,
        sameNode: el === (window as any).__caretField,
        focused: el === document.activeElement,
      }
    })
  const before = await read()
  expect(before).toMatchObject({ value: text, caret: 5, collapsed: true, focused: true })
  await page.keyboard.type('Z')
  // Includes asynchronous persistence/echo, not just the immediate input event.
  await page.waitForTimeout(1_000)
  return { before, after: await read() }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 900 })
  await openHome(page)
})

test('persisted New task launch draft retains a native middle edit', async ({ page }, info) => {
  await page.getByRole('button', { name: 'New task', exact: true }).first().click()
  const result = await nativeMiddleEdit(
    page,
    page.getByRole('textbox', { name: 'What do you want to work on?', exact: true }),
  )
  const screenshot = await page.screenshot()
  writeFileSync(info.outputPath('launch-draft.png'), screenshot)
  await info.attach('launch-draft', { body: screenshot, contentType: 'image/png' })
  expect(result.after).toEqual({
    value: 'abcdeZfghijklmnopqrst',
    caret: 6,
    collapsed: true,
    sameNode: true,
    focused: true,
  })
})
