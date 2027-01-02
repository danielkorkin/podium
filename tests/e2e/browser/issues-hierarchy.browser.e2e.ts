import { type APIRequestContext, expect, type Page, test } from '@playwright/test'
import { TRPC_REQUEST_HEADERS } from '@podium/protocol'
import { deferUpdateOffers, openBoardColumn, RELAY, saveTaskForLater } from './_harness'

/**
 * Runtime verification of the hierarchical issue tracker view (#85) against the
 * REAL Live UI on the harness relay: sub-tasks are hidden at the top level by
 * default (board and list), the parent grows an Epic badge + n/m progress, and a
 * list-row chevron expands the nested children. The unified sidebar only shows issues
 * that own a worktree; these fixtures are worktree-less, so there is no sidebar leg.
 *
 * Desktop-only: the assertions target the desktop board and list layouts.
 */
test.skip(({ isMobile }) => isMobile, 'desktop hierarchy board/list test')

/** Open the Live UI app shell pointed at the harness relay with the e2e API. */
async function openShell(page: Page): Promise<void> {
  await deferUpdateOffers(page)
  await page.goto(`/?server=${RELAY}&e2e=1`)
  await page.waitForFunction(() => !document.querySelector('.app-loading'), undefined, {
    timeout: 60_000,
  })
  await page.locator('aside').first().waitFor({ state: 'visible', timeout: 60_000 })
}

/** Create a worktree-less Backlog issue via the composer and wait for its card. */
async function createBacklogIssue(page: Page, title: string): Promise<void> {
  await saveTaskForLater(page, title)
  await openBoardColumn(page, 'Backlog')
}

test('issues hierarchy: nested children, epic badge + fraction, list chevron', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Tasks' })
    .click()

  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  // ---- Seed a parent + child: create the parent, then add a sub-issue inline ----
  const stamp = Date.now()
  const parentTitle = `E2E hier parent ${stamp}`
  const childTitle = `E2E hier child ${stamp}`
  await createBacklogIssue(page, parentTitle)

  const backlogColumn = board
    .getByTestId('issue-column')
    .filter({ has: page.getByRole('heading', { name: 'Backlog', exact: true }) })
    .first()
  const parentCard = backlogColumn.getByText(parentTitle, { exact: false })
  await expect(parentCard).toBeVisible({ timeout: 15_000 })

  await parentCard.click()
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })
  const subIssues = issuePage.getByTestId('sub-issues')
  await subIssues.getByRole('button', { name: /Add sub-task/ }).click({ timeout: 10_000 })
  const input = subIssues.getByLabel('Sub-task title')
  await input.fill(childTitle)
  await input.press('Enter')
  await expect(
    subIssues.getByRole('button', { name: new RegExp(childTitle) }),
    'the child row appears on the parent page',
  ).toBeVisible({ timeout: 15_000 })

  await page.locator('button[aria-label="Back"]').click({ timeout: 10_000 })
  await page.reload()
  await page.waitForFunction(() => !document.querySelector('.app-loading'), undefined, {
    timeout: 60_000,
  })
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Tasks' })
    .click()
  await expect(board).toBeVisible({ timeout: 10_000 })

  // ---- Board (default = nested): child hidden, parent shows Epic badge + 0/1 ----
  await expect(
    board.getByText(childTitle, { exact: false }),
    'the child card is hidden at the top level of the board',
  ).toHaveCount(0, { timeout: 15_000 })
  const parentCardBox = backlogColumn
    .locator('[data-issue-id]')
    .filter({ hasText: parentTitle })
    .first()
  await expect(
    parentCardBox.getByTitle('Epic', { exact: true }),
    'the parent card grows an Epic badge',
  ).toBeVisible({ timeout: 15_000 })
  await expect(
    parentCardBox.getByText('0/1', { exact: true }),
    'the parent card rolls its children up as a 0/1 fraction',
  ).toBeVisible()

  // ---- List layout: chevron expands the nested (indented) child row ----
  await page
    .getByTestId('tasks-toolbar')
    .getByRole('button', { name: 'List', exact: true })
    .click({ timeout: 10_000 })
  const list = page.locator('[data-testid="issues-list"]')
  await expect(list).toBeVisible({ timeout: 10_000 })

  const parentRow = list.locator('[data-issue-id]').filter({ hasText: parentTitle }).first()
  await expect(parentRow).toBeVisible({ timeout: 10_000 })
  await expect(parentRow.getByTitle('Epic', { exact: true }), 'list row Epic badge').toBeVisible()
  await expect(list.getByText(childTitle, { exact: false })).toHaveCount(0)

  await parentRow.locator(`[aria-label="Expand ${parentTitle}"]`).click({ timeout: 10_000 })
  const childRow = list.locator('[data-issue-id]').filter({ hasText: childTitle }).first()
  await expect(childRow, 'expanding the parent reveals the nested child row').toBeVisible({
    timeout: 10_000,
  })
  // The child row is indented relative to its parent.
  const parentPad = await parentRow.evaluate((el) => getComputedStyle(el).paddingLeft)
  const childPad = await childRow.evaluate((el) => getComputedStyle(el).paddingLeft)
  expect(Number.parseFloat(childPad), 'child row is indented').toBeGreaterThan(
    Number.parseFloat(parentPad),
  )

  // Collapse hides it again.
  await parentRow.locator(`[aria-label="Collapse ${parentTitle}"]`).click({ timeout: 10_000 })
  await expect(list.getByText(childTitle, { exact: false })).toHaveCount(0, { timeout: 10_000 })

  // Restore the Board layout for sibling specs: the choice is kept on the shared
  // server, so wait until it has been saved before this page closes.
  const saved = page.waitForResponse((response) => {
    const body = response.request().postData() ?? ''
    return body.includes('issues.display') && body.includes('\\"layout\\":\\"board\\"')
  })
  await page
    .getByTestId('tasks-toolbar')
    .getByRole('button', { name: 'Board', exact: true })
    .click({ timeout: 10_000 })
  await expect(list).toHaveCount(0, { timeout: 10_000 })
  expect((await saved).ok()).toBe(true)

  // ---- Unified sidebar: worktree-less issues never appear there ----
  const aside = page.locator('aside').first()
  await expect(aside.getByText(parentTitle, { exact: false })).toHaveCount(0)
  await expect(aside.getByText(childTitle, { exact: false })).toHaveCount(0)
})
