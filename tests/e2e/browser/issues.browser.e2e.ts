import { type APIRequestContext, expect, type Page, test } from '@playwright/test'
import { TRPC_REQUEST_HEADERS } from '@podium/protocol'
import { deferUpdateOffers, openBoardColumn, RELAY, saveTaskForLater } from './_harness'

/**
 * Runtime verification of the Issues board against the REAL Live UI on the harness
 * relay. Covers the browser-only flow that unit tests cannot: the Sidebar "Issues"
 * nav button switching the main view, the kanban rendering one column per lifecycle
 * stage, the New Issue dialog creating a worktree-less (startNow=false) issue that
 * lands in Backlog via the live normalized issue feed (no manual refetch), and
 * the detail panel's Stage selector moving a card across columns.
 *
 * The committed _harness `openApp`/`gotoWorkspace` helpers enter a worktree
 * *workspace*; the Issues board is a top-level view reached from the desktop
 * Sidebar's app-tools row, so we drive the DOM directly (mirroring clickable-files)
 * and click the "Issues" nav button instead.
 *
 * Desktop-only: the "Issues" nav button lives in the <aside> Sidebar, which the
 * mobile layout (MobileApp) does not render.
 */
test.skip(
  ({ isMobile }) => isMobile,
  'desktop test (Issues nav button lives in the <aside> Sidebar)',
)

/** Open the Live UI app shell pointed at the harness relay, with the e2e test API
 *  enabled, and wait for the cold-start load to finish. */
async function openShell(page: Page): Promise<void> {
  await deferUpdateOffers(page)
  await page.goto(`/?server=${RELAY}&e2e=1`)
  await page.waitForFunction(() => !document.querySelector('.app-loading'), undefined, {
    timeout: 60_000,
  })
  // The desktop layout renders an <aside> sidebar; wait for it so the app-tools row
  // (which holds the Issues nav button) is mounted.
  await page.locator('aside').first().waitFor({ state: 'visible', timeout: 60_000 })
}

const HTTP = RELAY.replace(/^ws/, 'http')

async function rpc<T>(
  request: APIRequestContext,
  proc: string,
  input?: unknown,
  method: 'post' | 'get' = 'post',
): Promise<T> {
  const response =
    method === 'get'
      ? await request.get(`${HTTP}/trpc/${proc}`, { headers: TRPC_REQUEST_HEADERS })
      : await request.post(`${HTTP}/trpc/${proc}`, { data: input ?? {} })
  if (!response.ok()) throw new Error(`${proc} -> ${response.status()}: ${await response.text()}`)
  const body = (await response.json()) as { result?: { data?: T } }
  return body.result?.data as T
}

test('proposed lane approves a card into Backlog through the real UI', async ({
  page,
  request,
}) => {
  const repos = await rpc<string[]>(request, 'repos.list', undefined, 'get')
  const repoPath = repos[0]
  if (!repoPath) throw new Error('harness registered no repo')
  const title = `E2E proposal ${Date.now()}`
  const created = await rpc<{ id: string }>(request, 'issues.create', {
    repoPath,
    title,
    description: 'A concise human proposal summary.',
    startNow: false,
  })
  await rpc(request, 'issues.update', { id: created.id, patch: { stage: 'proposed' } })

  await page.setViewportSize({ width: 1500, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click()
  const board = page.getByRole('region', { name: 'Tasks' })
  // Scoped by the column's own test id (POD-591) rather than by its width
  // class: the board's column width is a design value that has already moved
  // once, and a selector spelled as a Tailwind arbitrary value breaks silently
  // when it does — the filter still matches an ancestor and "not in Backlog"
  // stops being exact.
  const column = (name: string) =>
    board
      .getByTestId('issue-column')
      .filter({ has: page.getByRole('heading', { name, exact: true }) })
      .first()
  await openBoardColumn(page, 'Proposed')
  const proposed = column('Proposed')
  const card = proposed.locator('[data-issue-id]').filter({ hasText: title })
  await expect(card).toBeVisible({ timeout: 15_000 })
  // POD-591 changed both of these deliberately, so the assertions follow rather
  // than pin the old shape:
  //  · the card no longer carries the description — it is three fixed slots
  //    (ref row / title / state line) so a column scans at a constant rhythm,
  //    and the description lives on the peek and the detail page;
  //  · Approve is revealed on hover instead of sitting under all 140 proposals
  //    as a permanent three-button bar.
  await expect(card).toContainText(title)
  await card.hover()
  // The actions live beside the card button (siblings under the card's outer
  // wrapper), not inside `[data-issue-id]` — scope to the column. One proposal
  // exists on a fresh harness, so the column holds exactly this one.
  const actions = proposed.getByTestId('proposal-actions')
  await expect(actions).toBeVisible()
  await actions.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(card).toHaveCount(0, { timeout: 15_000 })
  await openBoardColumn(page, 'Backlog')
  await expect(column('Backlog').getByText(title, { exact: false })).toBeVisible({
    timeout: 15_000,
  })
})

/**
 * A PLAIN CLICK ON A CARD OPENS IT (POD-1087).
 *
 * This is the board's primary gesture and it broke without a single unit test
 * turning red: the card's drag wrapper took `setPointerCapture` on pointerdown,
 * and a captured pointer retargets the compatibility mouse events, so the
 * generated `click` fired on the wrapper instead of the card's own <button>.
 * jsdom/happy-dom do not model that retarget, so only a real browser can hold
 * this line. It creates its issue over tRPC rather than through the composer so
 * a broken dialog cannot mask the gesture it is here to protect.
 */
test('issues board: a plain click on a card opens its task page', async ({ page, request }) => {
  const repos = await rpc<string[]>(request, 'repos.list', undefined, 'get')
  const repoPath = repos[0]
  if (!repoPath) throw new Error('harness registered no repo')
  const title = `E2E click-to-open ${Date.now()}`
  await rpc(request, 'issues.create', { repoPath, title, description: 'click me', startNow: false })

  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  await openBoardColumn(page, 'Backlog')
  const card = page.locator('[data-issue-id]').filter({ hasText: title }).first()
  await expect(card).toBeVisible({ timeout: 30_000 })

  await card.click()

  // The page replaces the board in place, so "opened" is both halves: the detail
  // header is up AND the board is gone. Asserting only the first would pass on a
  // board that merely rendered a peek beside itself.
  await expect(page.locator('button[aria-label="Back"]')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('issues-board')).toBeHidden()
  expect(page.url()).toContain('/issues/')
})

test('issues board: renders the stage columns, creates a Backlog issue, and moves its stage', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)

  // ---- Navigate to the Issues board via the Sidebar nav button ----
  // The sidebar redesign made this a labelled nav row (no title attr) — target the
  // exact-named button inside the aside so worktrees named "…issues…" can't collide.
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })

  // The board is a <section aria-label="Issues"> with a header and six stage columns.
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  // ---- Every lifecycle stage has a column, open or as a strip that opens ----
  for (const stage of ['Proposed', 'Backlog', 'Planning', 'In Progress', 'Review', 'Done'])
    await openBoardColumn(page, stage)

  // ---- New task, saved for later: no agent and no git worktree ----
  // A unique marker so it can't collide with a sibling spec or a re-run
  // sharing the same relay state.
  const title = `E2E board issue ${Date.now()}`
  await saveTaskForLater(page, title)
  await openBoardColumn(page, 'Backlog')

  // ...and the new card appears under Backlog (live via the normalized issue feed).
  // Scope to the actual column container (each is a fixed-width column) rather
  // than any ancestor div with a matching heading, so "not in Backlog" is exact.
  // Scoped by the column's own test id (POD-591) rather than by its width
  // class: the board's column width is a design value that has already moved
  // once, and a selector spelled as a Tailwind arbitrary value breaks silently
  // when it does — the filter still matches an ancestor and "not in Backlog"
  // stops being exact.
  const column = (name: string) =>
    board
      .getByTestId('issue-column')
      .filter({ has: page.getByRole('heading', { name, exact: true }) })
      .first()
  const backlogColumn = column('Backlog')
  const card = backlogColumn.getByText(title, { exact: false })
  await expect(card, 'the new issue card appears under Backlog').toBeVisible({ timeout: 15_000 })

  // ---- Move the issue's stage via the issue page's Status PropertyMenu ----
  await card.click()
  // Opening a card now renders the full issue page in-view (data-testid="issue-page"),
  // not an overlay drawer. Its main column shows the title as an editable button.
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })
  await expect(issuePage.getByText(title, { exact: false })).toBeVisible({ timeout: 10_000 })

  // The Status row is a Linear-style PropertyMenu (Task 9) in the desktop aside —
  // scope to the aside so the mirrored mobile Details rows don't double-match. It
  // currently reads "Backlog".
  const statusTrigger = page.getByTestId('issue-aside').getByTestId('status-trigger')
  await expect(statusTrigger).toContainText('Backlog')

  // Escape closes the menu WITHOUT navigating Back — the issue page stays open.
  // (Option accessible names double up the glyph's label, so match by text.)
  await statusTrigger.click()
  const menu = page.locator('[data-slot="dropdown-menu-content"]')
  const planning = menu.getByRole('menuitem').filter({ hasText: 'Planning' })
  await expect(planning).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0, { timeout: 10_000 })
  await expect(issuePage).toBeVisible()

  // Now actually change the stage: reopen and pick "Planning".
  await statusTrigger.click()
  await planning.click({ timeout: 10_000 })
  await expect(statusTrigger).toContainText('Planning', { timeout: 10_000 })

  // Return to the board via the header Back button, then assert the
  // card has left Backlog and now lives under Planning (live via the broadcast).
  await page.locator('button[aria-label="Back"]').click({ timeout: 10_000 })

  const planningColumn = column('Planning')
  await expect(
    planningColumn.getByText(title, { exact: false }),
    'the card moved to Planning',
  ).toBeVisible({ timeout: 15_000 })
  await expect(
    backlogColumn.getByText(title, { exact: false }),
    'the card is no longer in Backlog',
  ).toHaveCount(0)
})

test('New task from a column files the task there, and an unfinished one is kept', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  await openBoardColumn(page, 'Planning')
  await board.getByRole('button', { name: 'New task in Planning' }).click()
  const box = page.getByTestId('new-task-overlay')
  const prompt = box.getByRole('textbox', { name: 'What do you want to work on?' })
  await expect(prompt).toBeFocused({ timeout: 10_000 })
  const title = `E2E planned ${Date.now()}`
  await prompt.fill(title)

  // Esc hands the board back; the words are still there the next time.
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await board.getByRole('button', { name: 'New task in Planning' }).click()
  await expect(prompt).toHaveValue(title)

  await box.getByRole('button', { name: 'Save to Planning' }).click({ timeout: 15_000 })
  await expect(box).toHaveCount(0, { timeout: 15_000 })
  await expect(
    board
      .getByTestId('issue-column')
      .filter({ has: page.getByRole('heading', { name: 'Planning', exact: true }) })
      .getByText(title, { exact: false }),
  ).toBeVisible({ timeout: 15_000 })
})

test('a row that arrives in the sidebar rests unshaded with Reduce Motion on', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await openBoardColumn(page, 'Planning')
  await board.getByRole('button', { name: 'New task in Planning' }).click()
  const box = page.getByTestId('new-task-overlay')
  const title = `E2E arrived ${Date.now()}`
  await box.getByRole('textbox', { name: 'What do you want to work on?' }).fill(title)
  await box.getByRole('button', { name: 'Save to Planning' }).click({ timeout: 15_000 })

  // Only the wash's fade hides it, and Reduce Motion drops the fade.
  const arrived = page.locator('aside').first().locator('.row-arrive').filter({ hasText: title })
  await expect(arrived).toBeVisible({ timeout: 15_000 })
  const wash = await arrived
    .locator('> *')
    .first()
    .evaluate((row) => getComputedStyle(row, '::before').opacity)
  expect(wash).toBe('0')
})

test('a task saved for later opens on its start controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  const title = `E2E agent default ${Date.now()}`
  await saveTaskForLater(page, title)
  await openBoardColumn(page, 'Backlog')
  await board.getByText(title, { exact: false }).click({ timeout: 15_000 })
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })
  const next = issuePage.getByTestId('issue-next')
  await expect(next.getByRole('button', { name: 'Agent' })).toBeVisible({ timeout: 10_000 })
  await expect(next.getByRole('button', { name: 'Start work' })).toBeVisible()
})

test('issues board: flag an issue for human, badge appears live, then resolve', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)

  // Target the app-tools icon button by its title attribute — the accessible-name
  // selector now collides with the "Issues" sidebar tab and any worktree named "…issues…".
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  // ---- Create a Backlog issue (startNow=false → no worktree op) ----
  const title = `E2E needs-human ${Date.now()}`
  await saveTaskForLater(page, title)
  await openBoardColumn(page, 'Backlog')

  const backlogColumn = board
    .getByTestId('issue-column')
    .filter({ has: page.getByRole('heading', { name: 'Backlog', exact: true }) })
    .first()
  const card = backlogColumn.getByText(title, { exact: false })
  await expect(card, 'the new issue card appears under Backlog').toBeVisible({ timeout: 15_000 })

  // ---- Open the issue page and flag for human via the overflow menu ----
  await card.click()
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })
  await expect(issuePage.getByText(title, { exact: false })).toBeVisible({ timeout: 10_000 })

  // A question on a task parked in Backlog waits, so the work is taken up first.
  const statusTrigger = page.getByTestId('issue-aside').getByTestId('status-trigger')
  await statusTrigger.click()
  await page
    .locator('[data-slot="dropdown-menu-content"]')
    .getByRole('menuitem')
    .filter({ hasText: 'Planning' })
    .click({ timeout: 10_000 })
  await expect(statusTrigger).toContainText('Planning', { timeout: 10_000 })

  // "Flag for human…" sits in the header overflow (…) menu and asks for the
  // question in the app's own dialog, with the cursor already in the field.
  const question = 'Which API key should we use?'
  await page.locator('button[aria-label="More actions"]').click({ timeout: 10_000 })
  await page.getByRole('menuitem', { name: /Flag for human/ }).click({ timeout: 10_000 })
  await expect(page.getByRole('textbox', { name: 'Question (optional)' })).toBeFocused()
  await page.keyboard.type(question)
  await page.getByRole('button', { name: 'Flag task' }).click()

  // The page now shows the needs-human banner with the question prominently.
  await expect(page.getByTestId('needs-human').getByText(question)).toBeVisible({ timeout: 10_000 })

  // Return to the board (the issue page REPLACES it in-view, so the card is only in
  // the DOM once we're back) — the card now grows a needs-human icon live.
  await page.locator('button[aria-label="Back"]').click({ timeout: 10_000 })
  await openBoardColumn(page, 'Planning')
  const flaggedCard = board.locator('[data-issue-id]').filter({ hasText: title })
  const needsHuman = flaggedCard.getByTitle('Needs you')
  await expect(needsHuman, 'the card shows the needs-human indicator').toBeVisible({
    timeout: 15_000,
  })

  // ---- Reopen the page and Resolve → the flag clears ----
  await flaggedCard.click()
  await expect(issuePage).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('needs-human').getByText(question)).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Resolve' }).click({ timeout: 10_000 })
  // The banner (with its question) is gone from the page.
  await expect(page.getByTestId('needs-human').getByText(question)).toBeHidden({ timeout: 10_000 })

  // Back on the board, the card's needs-human indicator has disappeared.
  await page.locator('button[aria-label="Back"]').click({ timeout: 10_000 })
  await expect(needsHuman, 'the needs-human indicator disappears after resolve').toHaveCount(0, {
    timeout: 15_000,
  })
})

test('issue page: add a comment and it appears in the activity feed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)

  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  // ---- Create a Backlog issue (startNow=false → no worktree op) ----
  const title = `E2E comment ${Date.now()}`
  await saveTaskForLater(page, title)
  await openBoardColumn(page, 'Backlog')

  const backlogColumn = board
    .getByTestId('issue-column')
    .filter({ has: page.getByRole('heading', { name: 'Backlog', exact: true }) })
    .first()
  const card = backlogColumn.getByText(title, { exact: false })
  await expect(card, 'the new issue card appears under Backlog').toBeVisible({ timeout: 15_000 })

  // ---- Open the issue page and post a comment ----
  await card.click()
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })

  const body = `Hello from e2e ${Date.now()}`
  await issuePage.getByLabel('Add a comment').fill(body)
  await issuePage.getByRole('button', { name: 'Post', exact: true }).click({ timeout: 10_000 })

  // The comment lands in the activity feed live (via the normalized issue feed)
  // and the compose box clears. Scope to the feed: while the post is in flight the
  // same text still sits in the (disabled) compose textarea, which would otherwise
  // trip the strict-mode locator.
  await expect(
    issuePage.getByTestId('activity-feed').getByText(body, { exact: false }),
  ).toBeVisible({ timeout: 15_000 })
  await expect(issuePage.getByLabel('Add a comment')).toHaveValue('')
})

test('issue page: add a sub-issue inline and the child row appears with a 0/1 count', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)

  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  // ---- Create a parent Backlog issue (startNow=false → no worktree op) ----
  const parentTitle = `E2E parent ${Date.now()}`
  await saveTaskForLater(page, parentTitle)
  await openBoardColumn(page, 'Backlog')

  const backlogColumn = board
    .getByTestId('issue-column')
    .filter({ has: page.getByRole('heading', { name: 'Backlog', exact: true }) })
    .first()
  const card = backlogColumn.getByText(parentTitle, { exact: false })
  await expect(card, 'the parent issue card appears under Backlog').toBeVisible({ timeout: 15_000 })

  // ---- Open the parent's issue page and add a sub-issue inline ----
  await card.click()
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })

  const subIssues = issuePage.getByTestId('sub-issues')
  await expect(subIssues.getByRole('heading', { name: 'Sub-tasks' })).toBeVisible()

  // Reveal the inline input, type a child title, press Enter to create it.
  // The section speaks "sub-task" now (POD-1163), not "sub-issue".
  await subIssues.getByRole('button', { name: /Add sub-task/ }).click({ timeout: 10_000 })
  const childTitle = `E2E child ${Date.now()}`
  const input = subIssues.getByLabel('Sub-task title')
  await expect(input).toBeFocused({ timeout: 10_000 })
  await input.fill(childTitle)
  await input.press('Enter')

  // The child row appears live (via the normalized issue feed), the input clears
  // but stays open for rapid entry, and the section header shows the 0/1 count.
  await expect(
    subIssues.getByRole('button', { name: new RegExp(childTitle) }),
    'the child row appears in the sub-issues section',
  ).toBeVisible({ timeout: 15_000 })
  await expect(input, 'the input clears but stays open for rapid entry').toHaveValue('')
  await expect(subIssues.getByText('0/1', { exact: true })).toBeVisible({ timeout: 15_000 })
})

/** Save a Backlog task for later and make its column visible. */
async function createBacklogIssue(page: Page, title: string): Promise<void> {
  await saveTaskForLater(page, title)
  await openBoardColumn(page, 'Backlog')
}

test('issues keyboard: j / j / Enter opens the second issue in board order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  // Guarantee at least two focusable cards on the board.
  const stamp = Date.now()
  await createBacklogIssue(page, `E2E keynav one ${stamp}`)
  await createBacklogIssue(page, `E2E keynav two ${stamp}`)

  const cards = board.locator('[data-issue-id]')
  await expect.poll(async () => cards.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

  // Blur any focused control so the window key handler is active (guard skips inputs).
  // The board dropped its restating H1 with POD-365, so there is no "Tasks"
  // heading anymore — the Backlog column heading is the same kind of target
  // (plain chrome with no click handler) for moving focus out of inputs.
  await board.getByRole('heading', { name: 'Backlog', exact: true }).click()

  // First `j` focuses the first card, the second `j` the second (ring-2 class).
  await page.keyboard.press('j')
  await expect(cards.nth(0)).toHaveClass(/ring-2/, { timeout: 10_000 })
  await page.keyboard.press('j')
  await expect(cards.nth(1)).toHaveClass(/ring-2/, { timeout: 10_000 })

  // Modifier-guard regression check: a modifier chord (Cmd/Ctrl+P) must be ignored
  // by the board key handler — it must NOT open any anchored property menu/dialog.
  await page.keyboard.press('Meta+p')
  await page.keyboard.press('Control+p')
  await expect(
    page.locator('[role="menu"], [role="dialog"]'),
    'a modifier chord opens no menu/dialog',
  ).toHaveCount(0)

  // The second card's title — Enter should open THIS issue's page.
  const secondTitle = (await cards.nth(1).locator('.line-clamp-2').first().textContent())?.trim()
  expect(secondTitle && secondTitle.length > 0).toBeTruthy()

  await page.keyboard.press('Enter')
  const issuePage = page.locator('[data-testid="issue-page"]')
  await expect(issuePage).toBeVisible({ timeout: 10_000 })
  await expect(
    issuePage.getByText(secondTitle as string, { exact: false }),
    'Enter opened the second (focused) issue',
  ).toBeVisible({ timeout: 10_000 })
})

test('issues keyboard: x / x selects two issues, bulk stage change moves both', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })

  const stamp = Date.now()
  await createBacklogIssue(page, `E2E bulk one ${stamp}`)
  await createBacklogIssue(page, `E2E bulk two ${stamp}`)

  const cards = board.locator('[data-issue-id]')
  await expect.poll(async () => cards.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

  // Capture the two ids that j/j will focus (board/nav order = DOM order).
  const id0 = await cards.nth(0).getAttribute('data-issue-id')
  const id1 = await cards.nth(1).getAttribute('data-issue-id')
  expect(id0 && id1 && id0 !== id1).toBeTruthy()

  // The board dropped its restating H1 with POD-365, so there is no "Tasks"
  // heading anymore — the Backlog column heading is the same kind of target
  // (plain chrome with no click handler) for moving focus out of inputs.
  await board.getByRole('heading', { name: 'Backlog', exact: true }).click()

  // Focus + select the first two cards: j x j x.
  await page.keyboard.press('j')
  await page.keyboard.press('x')
  await page.keyboard.press('j')
  await page.keyboard.press('x')

  // The bulk bar appears with the count.
  const bulkBar = page.getByText('2 selected')
  await expect(bulkBar, 'the bulk bar shows two selected').toBeVisible({ timeout: 10_000 })

  // Bulk stage change → Done via the bar's Status PropertyMenu (POD-1074
  // renamed the bar's Stage trigger to Status).
  await page.getByRole('button', { name: 'Status', exact: true }).click({ timeout: 10_000 })
  const menu = page.locator('[data-slot="dropdown-menu-content"]')
  await menu.locator('input').first().fill('Done')
  await menu.getByRole('menuitem').filter({ hasText: 'Done' }).click({ timeout: 10_000 })

  // Marking Done records a close, so the close guard (POD-1126) asks for
  // confirmation — confirm it before asserting the move.
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^Close \d+/ })
    .click({ timeout: 10_000 })

  // Both selected issues now live under the Done column (live via the broadcast).
  await openBoardColumn(page, 'Done')
  const doneColumn = board
    .getByTestId('issue-column')
    .filter({ has: page.getByRole('heading', { name: 'Done', exact: true }) })
    .first()
  await expect(
    doneColumn.locator(`[data-issue-id="${id0}"]`),
    'the first selected issue moved to Done',
  ).toBeVisible({ timeout: 15_000 })
  await expect(
    doneColumn.locator(`[data-issue-id="${id1}"]`),
    'the second selected issue moved to Done',
  ).toBeVisible({ timeout: 15_000 })
})

test('Board and List switch in one press, and Display opens', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShell(page)
  await page.getByTestId('topbar-nav-issues').click({ timeout: 15_000 })
  const board = page.getByRole('region', { name: 'Tasks' })
  await expect(board).toBeVisible({ timeout: 10_000 })
  // At least one row, so the list has a stage group to render.
  await createBacklogIssue(page, `E2E display ${Date.now()}`)

  // Regression check for the Menu.GroupLabel-outside-Group crash, which took the
  // whole app down when Display opened.
  await page.getByRole('button', { name: 'Display', exact: true }).click({ timeout: 10_000 })
  await expect(page.locator('[data-slot="dropdown-menu-content"]')).toBeVisible()
  await page.keyboard.press('Escape')

  const toolbar = page.getByTestId('tasks-toolbar')
  await toolbar.getByRole('button', { name: 'List', exact: true }).click()
  const list = page.locator('[data-testid="issues-list"]')
  await expect(list, 'the List view renders').toBeVisible({ timeout: 10_000 })
  const backlogGroup = list.locator('section[aria-label="Backlog"]')
  await expect(
    backlogGroup.locator('[data-issue-id]').first(),
    'the Backlog group has a row',
  ).toBeVisible({ timeout: 10_000 })

  await toolbar.getByRole('button', { name: 'Board', exact: true }).click()
  await expect(list).toHaveCount(0, { timeout: 10_000 })
  await expect(page.getByTestId('issues-board')).toBeVisible()
})
