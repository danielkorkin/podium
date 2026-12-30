import { expect, test } from '@playwright/test'
import { openBoardColumn, openHome } from './_harness'

/**
 * Real browser coverage for the issue/session lifecycle: the unified sidebar's
 * issue menu tombstones both its draft issue and session while stopping the
 * runtime; the tracker exposes the tombstone through Show deleted and restores
 * the session as an exited record. Deleting that exited session from the
 * command palette then exercises the standalone session-tombstone path through real clicks.
 */
test.skip(({ isMobile }) => isMobile, 'desktop test (unified issue row lives in the aside)')
test.setTimeout(120_000)

test('sidebar issue delete removes its sessions and the tracker can restore the tombstone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openHome(page)

  // Launch this test's own draft, so rows seeded by other specs cannot stand in for it.
  const aside = page.locator('aside').first()
  await aside.getByTestId('new-task-button').click({ timeout: 60_000 })
  await page.getByTestId('cold-start-launch').first().click({ timeout: 30_000 })
  const selected = aside.locator('[data-issue-row][data-selected="true"]')
  await expect(selected).toBeVisible({ timeout: 30_000 })
  const issueId = await selected.getAttribute('data-issue-row')
  const target = aside.locator(`[data-issue-row="${issueId}"]`)

  await target.locator('button.flex-1').click({ button: 'right' })
  const issueMenu = page.locator('[role="menu"][aria-label="Task actions"]')
  await expect(issueMenu).toBeVisible({ timeout: 10_000 })

  await issueMenu.getByRole('menuitem', { name: 'Delete…', exact: true }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText('Tasks and sessions can be restored')
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()

  await expect(target).toHaveCount(0, { timeout: 20_000 })

  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })
  await page.getByTestId('tasks-filter-trigger').click()
  await page.getByRole('menuitemcheckbox', { name: 'Show deleted' }).click()
  await page.keyboard.press('Escape')

  await openBoardColumn(page, 'Backlog')
  const card = board.locator(`[data-issue-id="${issueId}"]`)
  const deletedCard = card.filter({ has: page.getByText('deleted', { exact: true }) })
  await expect(deletedCard).toBeVisible({ timeout: 15_000 })
  await deletedCard.click({ button: 'right' })
  await expect(issueMenu).toBeVisible({ timeout: 10_000 })
  await expect(issueMenu.getByRole('menuitem', { name: 'Restore', exact: true })).toBeVisible()
  await expect(issueMenu.getByRole('menuitem', { name: 'Delete…', exact: true })).toHaveCount(0)
  await issueMenu.getByRole('menuitem', { name: 'Restore', exact: true }).click()

  await expect(deletedCard).toHaveCount(0, { timeout: 15_000 })
  await target.locator('button.flex-1').click({ timeout: 15_000 })
  const exited = page.getByText('The agent process is no longer running.', { exact: false })
  await expect(exited).toBeVisible({ timeout: 15_000 })

  // Tabs only close views; the command palette owns the active session's delete.
  await page.keyboard.press('Control+k')
  const palette = page.locator('[aria-label="Command palette"]')
  await palette.getByRole('combobox').fill('Delete session')
  await palette.getByRole('option').filter({ hasText: 'Delete session' }).first().click()
  await expect(confirm).toContainText('Delete this session?')
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(exited).toHaveCount(0, { timeout: 15_000 })

  await page.reload()
  await page.waitForFunction(() => !document.querySelector('.app-loading'), undefined, {
    timeout: 60_000,
  })
  await expect(aside.getByTestId('new-task-button')).toBeVisible({ timeout: 60_000 })
  await expect(exited).toHaveCount(0)
})
