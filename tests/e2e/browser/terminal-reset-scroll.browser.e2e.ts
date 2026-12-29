import { expect, test } from '@playwright/test'
import { newSession, openApp, podium } from './_harness'

/**
 * Two terminal resets one frame apart (POD-235). Every host picture starts with one, so
 * resizing or switching agents can send them this close together.
 *
 * The first reset leaves less text, so the browser moves the scroll offset to 0 and queues a
 * scroll event for the next frame. The second reset clears xterm's row height before that event
 * arrives. xterm then worked out 0 / 0, kept NaN as its scroll position, and every later draw
 * threw "Cannot read properties of undefined (reading 'loadCell')".
 *
 * The gap has to fall inside one frame, so the script tries a range of short ones.
 */
test.skip(({ isMobile }) => isMobile, 'desktop panel verification')

test('two resets one frame apart leave the terminal drawable', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await openApp(page)
  // newSession waits for a DIFFERENT session than the active one, so let the first attach.
  await expect.poll(() => podium.screen(page), { timeout: 30_000 }).toContain('keyecho')
  await newSession(page, 'Shell')
  await expect.poll(() => podium.screen(page)).not.toContain('keyecho')
  const script =
    'for d in 001 003 005 007 009 011 001 003 005 007 009 011; do ' +
    String.raw`printf '\033c'; seq 200; sleep 0.3; ` +
    String.raw`printf '\033cone'; sleep 0.$d; printf '\033ctwo'; sleep 1; done; echo all-''done`
  await podium.send(page, `${script}\r`)
  await expect.poll(() => podium.screen(page), { timeout: 60_000 }).toContain('all-done')
  expect(errors).toEqual([])
})
