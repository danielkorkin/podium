import { type APIRequestContext, expect, test } from '@playwright/test'
import { TRPC_REQUEST_HEADERS } from '@podium/protocol'
import { newSession, openWorkspace, podium, RELAY } from './_harness'

/**
 * Acceptance flow for the redesigned issue peek card (POD-155) against the REAL
 * Live UI: a ref token printed into a live shell pane is linkified by the
 * terminal ref provider, a real mouse click opens the floating miniview card,
 * and the flow must preserve three honest levels: a quiet reference preview, the
 * dock's task panel with contextual actions, and a real full-page navigation.
 * Start work is exercised from the panel against the live server.
 */
test.skip(({ isMobile }) => isMobile, 'desktop pointer test (real mouse click on a terminal cell)')
test.setTimeout(120_000)

const HTTP = RELAY.replace(/^ws/, 'http')

async function rpc<T>(
  request: APIRequestContext,
  proc: string,
  input?: unknown,
  method: 'post' | 'get' = 'post',
): Promise<T> {
  const response =
    method === 'get'
      ? await request.get(
          `${HTTP}/trpc/${proc}${input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
          { headers: TRPC_REQUEST_HEADERS },
        )
      : await request.post(`${HTTP}/trpc/${proc}`, { data: input ?? {} })
  if (!response.ok()) throw new Error(`${proc} -> ${response.status()}: ${await response.text()}`)
  const body = (await response.json()) as { result?: { data?: T } }
  return body.result?.data as T
}

interface WireIssue {
  id: string
  displayRef?: string
  stage: string
  worktreePath?: string | null
}

test('terminal ref click opens the redesigned peek card; preview escalates through the task panel to the full page', async ({
  page,
  request,
}) => {
  // ---- Seed a startable issue with an agent-posted state note ----
  const repos = await rpc<string[]>(request, 'repos.list', undefined, 'get')
  const repoPath = repos[0]
  if (!repoPath) throw new Error('harness registered no repo')
  const title = `Peek acceptance probe ${Date.now()}`
  const description = 'Peek card acceptance probe.'
  const note = 'The direction is scoped. Start an agent here without leaving the peek.'
  const created = await rpc<{ id: string }>(request, 'issues.create', {
    repoPath,
    title,
    description,
    startNow: false,
  })
  const dependencyTitle = `Review dependency ${Date.now()}`
  const dependency = await rpc<{ id: string }>(request, 'issues.create', {
    repoPath,
    title: dependencyTitle,
    description: 'Related-task status icon probe.',
    startNow: false,
  })
  await rpc(request, 'issues.update', {
    id: dependency.id,
    patch: { stage: 'review' },
  })
  await rpc(request, 'issues.depAdd', { fromId: created.id, toId: dependency.id, type: 'related' })
  await rpc(request, 'issues.setState', { id: created.id, text: note })
  const listed = await rpc<WireIssue[]>(request, 'issues.list', { repoPath }, 'get')
  const ref = listed.find((i) => i.id === created.id)?.displayRef
  if (!ref) throw new Error('created issue has no displayRef')

  // ---- Print the ref into a real shell pane and click the linkified token ----
  await page.setViewportSize({ width: 1280, height: 820 })
  await openWorkspace(page)
  await newSession(page, 'Shell')
  await expect
    .poll(async () => (await podium.screen(page)).length, { timeout: 20_000 })
    .toBeGreaterThan(0)
  // Bare token on its own OUTPUT line (the echo line carries quotes/printf).
  await podium.send(page, `printf '%s\\n' '${ref}'\r`)
  await expect
    .poll(async () => (await podium.screen(page)).split('\n').includes(ref), { timeout: 15_000 })
    .toBe(true)

  const st = await page.evaluate(() => {
    const s = (
      window as unknown as { __podium: { state(): { cols: number; rows: number } } }
    ).__podium.state()
    return { cols: s.cols, rows: s.rows }
  })
  const card = page.getByRole('dialog', { name: `Reference ${ref}` })
  const clicked = await (async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const lines = (await podium.screen(page)).split('\n')
      const total = lines.length - 1
      const lineIndex = lines.lastIndexOf(ref)
      const screenRow = lineIndex - (total - st.rows)
      if (lineIndex >= 0 && screenRow >= 0 && screenRow < st.rows) {
        const box = await page.evaluate(() => {
          const els = Array.from(document.querySelectorAll('.xterm-screen')) as HTMLElement[]
          const el =
            els.find((e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0) ??
            els[0]
          const r = el.getBoundingClientRect()
          return { x: r.x, y: r.y, w: r.width, h: r.height }
        })
        const col = Math.min(3, ref.length - 1)
        const x = Math.round(box.x + (col + 0.5) * (box.w / st.cols))
        const y = Math.round(box.y + (screenRow + 0.5) * (box.h / st.rows))
        await page.mouse.move(x, y)
        await page.waitForTimeout(250)
        await page.mouse.click(x, y)
        if (await card.isVisible().catch(() => false)) return true
        try {
          await card.waitFor({ state: 'visible', timeout: 1500 })
          return true
        } catch {
          /* miss — recompute and retry */
        }
      } else {
        await page.waitForTimeout(300)
      }
    }
    return false
  })()
  expect(clicked, 'clicking the terminal ref opened the miniview card').toBe(true)

  // ---- The redesigned hierarchy (POD-155) ----
  await expect(card).toContainText(title)
  await expect(card.getByRole('button', { name: 'Status: Backlog', exact: true })).toBeVisible()
  await expect(card).toContainText(description)
  // Normal availability is silent: no "ready" chip, no blocker copy.
  await expect(card).not.toContainText(/ready/i)
  await expect(card).not.toContainText(/blocked/i)
  await expect(card.getByRole('button', { name: 'Run now' })).toBeVisible()

  // ---- Level 2: the task panel keeps the terminal in place and owns the actions ----
  await card.getByRole('button', { name: 'Open task' }).click()
  await expect(card).toHaveCount(0)
  const panel = page.locator('[data-right-dock-panel="issue"]')
  await expect(panel.getByTestId('dock-title')).toHaveText(title)
  await expect(panel.getByRole('button', { name: 'Status', exact: true })).toHaveText('Backlog')
  // The agent's posted note is the panel's to show; the card stays a glance.
  await expect(panel.getByTestId('dock-current-update')).toContainText(note)
  const relations = panel.getByTestId('dock-relations')
  await expect(relations.getByRole('button', { name: 'Status: Review', exact: true })).toBeVisible()
  await expect(relations).toContainText(dependencyTitle)

  await panel.getByRole('button', { name: 'More task actions' }).click()
  const menu = page.getByRole('menu', { name: 'Task actions' })
  await expect(menu.getByRole('menuitem', { name: 'Archive…', exact: true })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Delete…', exact: true })).toBeVisible()
  await panel.getByTestId('dock-title').click()
  await expect(menu).toHaveCount(0)

  // Optional review shot of the panel in situ (PEEK_SHOT=/abs/path.png).
  if (process.env.PEEK_SHOT) await page.screenshot({ path: process.env.PEEK_SHOT })

  // ---- Start work really starts the issue ----
  // Offered only before work has begun, which is why the seeded task stays in Backlog.
  const startWork = panel.getByRole('button', { name: 'Start work', exact: true })
  await expect(startWork).toBeVisible()
  await startWork.click()
  await expect
    .poll(
      async () => {
        const rows = await rpc<WireIssue[]>(request, 'issues.list', { repoPath }, 'get')
        const row = rows.find((i) => i.id === created.id)
        return row?.worktreePath ? row.stage : 'pending'
      },
      { timeout: 45_000 },
    )
    .toBe('in_progress')
  // Once started the issue is no longer startable — the launch box leaves the panel.
  await expect(panel.getByTestId('launch-box')).toHaveCount(0, { timeout: 15_000 })

  // ---- Level 3: full issue is an actual navigation, not another panel label ----
  await page.getByRole('button', { name: 'Open full screen', exact: true }).click()
  const fullPage = page.getByTestId('issue-page')
  await expect(fullPage).toBeVisible()
  await expect(fullPage).toContainText(title)
  const aside = fullPage.getByTestId('issue-aside')
  await expect(aside.getByRole('img', { name: 'Review' })).toBeVisible()
  await expect(aside).toContainText(dependencyTitle)
})
