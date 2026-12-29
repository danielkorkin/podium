/** The smallest real sign-in checks for both built apps. Run with PODIUM_PASSWORD set. */
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { devices, expect, test } from '@playwright/test'
import { LOCAL_DEVICE_SIGN_IN_COOKIE } from '@podium/protocol'

const password = process.env.PODIUM_PASSWORD
test.skip(!password, 'This check needs a password-protected isolated harness (PODIUM_PASSWORD).')
test.setTimeout(90_000)
const evidence = fileURLToPath(new URL('../../../.tmp/accounts-check', import.meta.url))

test('web signs in through the form, reloads with its cookie, and erases on sign-out', async ({
  page,
}) => {
  mkdirSync(evidence, { recursive: true })
  await page.goto('/')
  // The web form hides the email field and signs in the first admin (user:sole).
  await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0)
  await page.getByLabel('Password', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Wrong password')
  await page.getByLabel('Password', { exact: true }).fill(password!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForFunction(() => (globalThis as any).__podiumReplicaPath === 'kernel')
  await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
  const cookie = (await page.context().cookies()).find(
    (row) => row.name === LOCAL_DEVICE_SIGN_IN_COOKIE,
  )
  expect(cookie?.httpOnly).toBe(true)
  expect(
    await page.evaluate(() =>
      fetch('/auth/status')
        .then((response) => response.json())
        .then((status) => status.authed),
    ),
  ).toBe(true)
  await page.screenshot({ path: resolve(evidence, 'web-signed-in.png'), fullPage: true })
  await page.reload()
  await page.waitForFunction(() => (globalThis as any).__podiumReplicaPath === 'kernel')
  await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
  // Restored with the Settings sign-out control (b3039e1ae3 removed both; POD-6292).
  await page.evaluate(() => {
    history.pushState(null, '', `/settings/security${location.search}`)
    dispatchEvent(new PopStateEvent('popstate'))
  })
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible({
    timeout: 30_000,
  })
  await page.screenshot({ path: resolve(evidence, 'web-account-removal.png'), fullPage: true })
  await settings.getByRole('button', { name: 'Sign out', exact: true }).click()
  // The sign-in form opens once this account's data is erased. Wait for the form itself:
  // Settings, still open until then, has a Password row of its own.
  const signInForm = page
    .locator('form')
    .filter({ has: page.getByRole('button', { name: 'Sign in', exact: true }) })
  await expect(signInForm.getByLabel('Password', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(settings).toBeHidden()
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith('podium.kernel-replica.principal.')),
    ),
  ).toEqual([])
  expect(
    await page.evaluate(() =>
      fetch('/auth/status')
        .then((response) => response.json())
        .then((status) => status.authed),
    ),
  ).toBe(false)
  await page.screenshot({ path: resolve(evidence, 'web-signed-out.png'), fullPage: true })
})

test.describe('phone Expo web', () => {
  const phone = devices['Pixel 7']!
  test.use({
    viewport: phone.viewport,
    userAgent: phone.userAgent,
    deviceScaleFactor: phone.deviceScaleFactor,
    isMobile: phone.isMobile,
    hasTouch: phone.hasTouch,
  })

  test('signs in with the same cookie protocol and survives reload', async ({ page }) => {
    mkdirSync(evidence, { recursive: true })
    // Admit the fresh harness through its auth route before starting the phone.
    // The standard page fixture also preserves failures if teardown must time out.
    const anonymous = await page.request.get('/auth/status')
    expect(anonymous.ok()).toBe(true)
    expect((await anonymous.json()).authed).toBe(false)
    await page.goto('/mobile/', { waitUntil: 'domcontentloaded' })
    // One account with a password: the phone, like the web, asks for the password only.
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible({ timeout: 45_000 })
    await expect(page.getByLabel('Email', { exact: true })).toHaveCount(0)
    await page.getByLabel('Password', { exact: true }).fill(password!)
    await page.getByRole('button', { name: 'Log in', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Work', exact: true })).toBeVisible({
      timeout: 45_000,
    })
    await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
    expect(
      (await page.context().cookies()).find((row) => row.name === LOCAL_DEVICE_SIGN_IN_COOKIE)
        ?.httpOnly,
    ).toBe(true)
    const status = await page.request.get('/auth/status')
    expect((await status.json()).authed).toBe(true)
    await page.screenshot({
      path: resolve(evidence, 'phone-signed-in.png'),
      fullPage: true,
      animations: 'disabled',
      timeout: 10_000,
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('tab', { name: 'Work', exact: true })).toBeVisible({
      timeout: 45_000,
    })
    await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
  })
})
