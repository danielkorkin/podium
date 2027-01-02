import { TRPC_REQUEST_HEADERS } from '@podium/protocol'
/**
 * RUNTIME VERIFICATION FOR THE WALKING SKELETON (POD-351).
 *
 * `sessions.rename` is the one command running on the target path in production
 * config (`renameProc` → `dispatchRename` → `renameOnTargetPath`). Every other
 * assertion in this issue is a unit or integration one; this file is the only
 * place the whole vertical runs against a REAL STACK with a REAL BROWSER and a
 * real click — the relay, the built web bundle, the WebSocket feed, the replica
 * and the outbox.
 *
 * It exists because the acceptance criterion says "REAL runtime UI verification",
 * and because a rename that unit-tests perfectly and never repaints a second
 * client is exactly the failure a unit suite cannot see.
 *
 * WHAT IS COVERED HERE
 *   1. Rename from the web UI, ONLINE → converges on a SECOND CLIENT.
 *   2. Rename from the web UI, OFFLINE → paints optimistically on the author,
 *      then drains on reconnect and converges on the second client.
 *
 * WHAT IS NOT, AND WHY — the different-user denial. The criterion asks for a
 * client of a DIFFERENT user to be denied on the write path. That is not
 * expressible at runtime today: authentication is one shared password and
 * `client_sessions` has no user column (readiness §3.2), so the transport cannot
 * mint a second person — every browser here is the same principal by
 * construction. Producing one would mean faking the very thing under test.
 *
 * It IS proven, at the enforcement point where a principal is an argument:
 * `apps/server/src/modules/sessions/rename-shadow.test.ts` ("an agent whose human
 * does NOT hold the session is denied at apply") and `rename-offline.test.ts`
 * (revoked owner, revoked grant, revoked delegating human). POD-1075 makes the
 * runtime half possible; the ledger records the gap rather than implying it away.
 */

import { join } from 'node:path'
import { type APIRequestContext, expect, type Page, test } from '@playwright/test'
import { HttpBootstrapSource } from '@podium/client-core/sync-stream'
import { LOCAL_DEVICE_SIGN_IN_COOKIE } from '@podium/protocol'
import { openApp, RELAY } from './_harness'

/**
 * Screenshots land in the REPO, not in test-results/: they are this issue's runtime
 * evidence and are attached to POD-351, so they have to survive the run. A
 * scratchpad or test-results path does not render in the issue sidebar.
 */
const EVIDENCE = join(import.meta.dirname, '../../../docs/evidence/pod-351')
const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(EVIDENCE, `${name}.png`), fullPage: false })

const PHASE3_EVIDENCE = join(import.meta.dirname, '../../../docs/evidence/pod-1283')
const phase3Shot = (page: Page, name: string) =>
  page.screenshot({ path: join(PHASE3_EVIDENCE, `${name}.png`), fullPage: false })
const HTTP = RELAY.replace(/^ws/, 'http')
const OWNER_PASSWORD = process.env.PODIUM_PASSWORD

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

async function login(
  request: APIRequestContext,
  userId: string,
  password: string,
): Promise<string> {
  const response = await request.post(`${HTTP}/auth/login`, { data: { email: userId, password } })
  if (!response.ok())
    throw new Error(`login ${userId} -> ${response.status()}: ${await response.text()}`)
  const { cookies } = await request.storageState()
  const cookie = cookies.find((row) => row.name === LOCAL_DEVICE_SIGN_IN_COOKIE)
  if (!cookie) throw new Error(`login ${userId} returned no ${LOCAL_DEVICE_SIGN_IN_COOKIE} cookie`)
  return cookie.value
}

test.skip(
  ({ isMobile }) => isMobile,
  'desktop verification: the rename affordance is the sidebar row',
)
test.setTimeout(240_000)

/**
 * CONVERGENCE IS OBSERVED ON THE SIDEBAR, NOT ON THE WORKSPACE TAB STRIP.
 *
 * Measured, not assumed: a diagnostic run showed each client carries its OWN open
 * pane (`?pane=<id>` in the URL) and renders a tab only for the panes IT has open.
 * The author's tab strip and the observer's are different sets. Asserting there
 * would have tested which pane the second browser happened to have focused —
 * exactly the "test name is a claim" failure, since the claim is about the FEED.
 *
 * The sidebar work list is rendered from each client's own replica and lists the
 * session on both, so it is the shared surface where convergence is visible. It is
 * also a real rename affordance: double-click opens the same `SessionNameEditor`
 * the workspace tab uses (sidebar-common.tsx), so this is still a real user
 * gesture, not a back door.
 */
const sidebar = (page: Page) => page.getByRole('complementary').first()

/** Everything this client currently renders in its work list. */
async function sidebarText(page: Page): Promise<string> {
  return ((await sidebar(page).textContent()) ?? '').trim()
}

/**
 * The AUTHOR renames through its own WORKSPACE TAB, which is addressed by session
 * id rather than by the name it currently shows.
 *
 * Name-addressed targeting would have coupled these two tests to each other:
 * they share one relay, so the second test would look for a label the first test
 * had already changed. Addressing the tab by id makes each test independent of
 * what the session happens to be called when it starts — which is also the honest
 * way to point at "the same session" while the thing under test IS its name.
 *
 * `[role="button"]` disambiguates the tab from the session PANE, which carries the
 * same `data-session` but renders the terminal rather than the label.
 */
const workspaceTab = (page: Page, sessionId: string) =>
  page.locator(`[data-session="${sessionId}"][role="button"]`)

/** The id of the session this client currently has open. */
async function openSessionId(page: Page): Promise<string> {
  const tab = page.locator('[data-session][role="button"]').first()
  await tab.waitFor({ state: 'visible', timeout: 45_000 })
  const id = await tab.getAttribute('data-session')
  if (!id) throw new Error('no data-session on the open workspace tab')
  return id
}

/** Connect the real app without asking its empty state to spawn an agent. The
 * recovery test creates its controlled target after the feed is attached. */
async function openBareApp(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('podium.panelMode', 'native'))
  const params = new URLSearchParams({ server: RELAY, e2e: '1' })
  await page.goto(`/?${params}`)
  await page.waitForFunction(() => !document.querySelector('.app-loading'), undefined, {
    timeout: 45_000,
  })
  await sidebar(page)
    .waitFor({ state: 'visible', timeout: 20_000 })
    .catch(async () => {
      throw new Error(
        `app shell missing at ${page.url()}: ${await page.locator('body').innerText()}`,
      )
    })
}

/** Rename through the UI exactly as a user does: double-click the tab, type, Enter. */
async function renameViaUi(page: Page, sessionId: string, to: string): Promise<void> {
  const tab = workspaceTab(page, sessionId)
  await tab.waitFor({ state: 'visible', timeout: 30_000 })

  // The tab is a drag handle as well as a control, so the first pointer sequence
  // after mount can be swallowed by the sortable sensor. Select it, settle, then
  // double-click — and retry once, because a flaky GESTURE would otherwise read as
  // a failure of the rename PATH, which is the thing actually under test.
  const editor = tab.locator('input[type="text"]').first()
  for (let attempt = 0; attempt < 2; attempt++) {
    await tab.click()
    await page.waitForTimeout(300)
    await tab.dblclick()
    const opened = await editor
      .waitFor({ state: 'visible', timeout: 10_000 })
      .then(() => true)
      .catch(() => false)
    if (opened) break
    if (attempt === 1) throw new Error(`rename editor never opened for ${sessionId}`)
  }

  await editor.fill(to)
  await editor.press('Enter')
}

/** The sidebar names the task. Observe the renamed session on the tab itself. */
async function expectConverged(page: Page, expected: string, sessionId: string): Promise<void> {
  await expect
    .poll(() => workspaceTab(page, sessionId).innerText(), { timeout: 90_000, intervals: [250] })
    .toContain(expected)
}

/** ...and the inverse, so a client that appended rather than replaced still fails. */
async function expectGone(page: Page, absent: string, sessionId: string): Promise<void> {
  await expect
    .poll(() => workspaceTab(page, sessionId).innerText(), { timeout: 60_000, intervals: [250] })
    .not.toContain(absent)
}

/** The label `openApp`'s empty-state spawn gives a fresh session. */
const FRESH_SESSION = 'New Claude session'

/** `member:entity:id` for every cached row. The stored principal is a JSON pair
 *  of the server's identity and the member. */
async function kernelEntityKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const opened = indexedDB.open('podium-kernel-replica')
        opened.onerror = () => reject(opened.error ?? new Error('failed to open kernel replica'))
        opened.onsuccess = () => {
          const db = opened.result
          const tx = db.transaction('entities', 'readonly')
          const rows = tx.objectStore('entities').getAll()
          rows.onerror = () => reject(rows.error ?? new Error('failed to read kernel entities'))
          rows.onsuccess = () => {
            const keys = (
              rows.result as Array<{ principal: string; entity: string; entityId: string }>
            ).map((row) => {
              const [, member] = JSON.parse(row.principal) as [string, string]
              return `${member}:${row.entity}:${row.entityId}`
            })
            db.close()
            resolve(keys)
          }
        }
      }),
  )
}

async function kernelOutboxStates(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const opened = indexedDB.open('podium-kernel-replica')
        opened.onerror = () => reject(opened.error ?? new Error('failed to open kernel replica'))
        opened.onsuccess = () => {
          const db = opened.result
          const tx = db.transaction('outbox', 'readonly')
          const rows = tx.objectStore('outbox').getAll()
          rows.onerror = () => reject(rows.error ?? new Error('failed to read kernel Outbox'))
          rows.onsuccess = () => {
            const states = (rows.result as Array<{ record?: { state?: string } }>).map(
              (row) => row.record?.state ?? 'unknown',
            )
            db.close()
            resolve(states)
          }
        }
      }),
  )
}

test.describe('session.rename on the target path, end to end', () => {
  test('online: a rename converges on a second client', async ({ page, context }) => {
    await openApp(page)

    // A SECOND CLIENT of the same user — a second tab is a second replica with its
    // own feed subscription, which is what convergence has to be observed on.
    const observer = await context.newPage()
    await openApp(observer)

    const sessionId = await openSessionId(page)

    // INSTRUMENT CHECK: the observer is rendering this session BEFORE the rename.
    // Without it, a convergence failure below is indistinguishable from an observer
    // that never rendered the session at all.
    const before = await workspaceTab(observer, sessionId).innerText()
    expect(before.length).toBeGreaterThan(0)

    const renamed = `skeleton-online-${Date.now()}`
    await renameViaUi(page, sessionId, renamed)

    // THE AUTHOR shows it (optimistic or authoritative — either is correct here).
    await expectConverged(page, renamed, sessionId)

    // THE OBSERVER converges through the delta feed. This is the assertion the whole
    // vertical exists for: contract -> handler -> Authority commit -> feed -> the
    // other replica -> its UI.
    await expectConverged(observer, renamed, sessionId)

    // ...and the old label is gone there. A client that appended rather than
    // replaced would pass the assertion above and fail this one.
    await expectGone(observer, FRESH_SESSION, sessionId)
    expect(before).not.toContain(renamed)

    await shot(page, '01-online-author')
    await shot(observer, '02-online-observer-converged')

    await observer.close()
  })

  test('offline: a rename paints optimistically, then drains and converges on reconnect', async ({
    page,
    context,
  }) => {
    await openApp(page)
    const observer = await context.newPage()
    await openApp(observer)

    // Seed a known shared starting point ONLINE and confirm both clients agree. If
    // the online path were broken, every offline assertion below would be measuring
    // the wrong failure.
    const sessionId = await openSessionId(page)
    const seed = `skeleton-seed-${Date.now()}`
    await renameViaUi(page, sessionId, seed)
    await expectConverged(observer, seed, sessionId)

    // GO OFFLINE. The client outbox is now the only thing holding the write.
    await context.setOffline(true)

    const offlineName = `skeleton-offline-${Date.now()}`
    await renameViaUi(page, sessionId, offlineName)

    // THE OPTIMISTIC OVERLAY — the author sees its own write with no server
    // involved. This is the optimistic path this issue shipped, running for real.
    await expectConverged(page, offlineName, sessionId)

    // The observer must NOT have it: nothing left the author's machine. Without
    // this the offline case is indistinguishable from an online one that succeeded.
    expect(await workspaceTab(observer, sessionId).innerText()).toContain(seed)
    expect(await workspaceTab(observer, sessionId).innerText()).not.toContain(offlineName)

    await shot(page, '03-offline-author-optimistic')
    await shot(observer, '04-offline-observer-still-old')

    // RECONNECT — the outbox drains, the write is re-authorized AT APPLY, and the
    // delta reaches the second client.
    await context.setOffline(false)

    await expectConverged(observer, offlineName, sessionId)
    await expectGone(observer, seed, sessionId)

    // The author still shows it after the round-trip — the authoritative row
    // replaced the overlay without flickering back to the pre-offline name.
    expect(await workspaceTab(page, sessionId).innerText()).toContain(offlineName)

    await shot(observer, '05-offline-observer-converged-after-drain')

    await observer.close()
  })
})

test('kernel Outbox dead-letter retry, edit, and discard after a live apply refusal', async ({
  browser,
  context: ownerContext,
}) => {
  test.skip(!OWNER_PASSWORD, 'requires PODIUM_PASSWORD so two production principals can log in')
  if (!OWNER_PASSWORD) return

  const owner = 'user:sole'
  const memberEmail = `phase3-member-${Date.now()}@example.com`
  const memberPassword = 'phase3-member-password'
  const ownerToken = await login(ownerContext.request, owner, OWNER_PASSWORD)
  await ownerContext.addCookies([
    {
      name: LOCAL_DEVICE_SIGN_IN_COOKIE,
      value: ownerToken,
      url: HTTP,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ])

  const invitation = await ownerContext.request.post(`${HTTP}/auth/members/invite`, {
    // An admin, because only admins may delete and restore a task (see THE REFUSAL).
    data: { email: memberEmail, role: 'admin', current: OWNER_PASSWORD },
  })
  if (!invitation.ok())
    throw new Error(`invite member -> ${invitation.status()}: ${await invitation.text()}`)
  const { invite } = (await invitation.json()) as { invite: { token: string } }
  const account = await ownerContext.request.post(`${HTTP}/auth/members/complete`, {
    data: {
      token: invite.token,
      email: memberEmail,
      displayName: 'Phase 3 Member',
      password: memberPassword,
    },
  })
  if (!account.ok()) throw new Error(`claim member -> ${account.status()}: ${await account.text()}`)
  const { userId: member } = (await account.json()) as { userId: string }

  const repos = await rpc<string[]>(ownerContext.request, 'repos.list', undefined, 'get')
  // The harness's own small repo, not this checkout.
  const repoPath = repos.find((repo) => repo.includes('zz-podium-e2e-repo-')) ?? repos[0]
  if (!repoPath) throw new Error('harness registered no repo')
  const memberContext = await browser.newContext({ baseURL: HTTP })
  try {
    const memberToken = await login(memberContext.request, memberEmail, memberPassword)
    await memberContext.addCookies([
      {
        name: LOCAL_DEVICE_SIGN_IN_COOKIE,
        value: memberToken,
        url: HTTP,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ])
    const memberPage = await memberContext.newPage()
    const issue = await rpc<{ id: string }>(ownerContext.request, 'issues.create', {
      repoPath,
      title: `Phase 3 outbox ${Date.now()}`,
      startNow: false,
    })
    const machines = await rpc<Array<{ id: string }>>(
      ownerContext.request,
      'machines.list',
      undefined,
      'get',
    )
    const machineId = machines[0]?.id
    if (!machineId) throw new Error('harness registered no machine')
    await rpc(ownerContext.request, 'machines.share', {
      id: machineId,
      grantee: member,
      verb: 'use',
      acknowledgeSharedMachine: true,
    })
    await expect
      .poll(async () =>
        (await rpc<Array<{ id: string }>>(memberContext.request, 'machines.list', undefined, 'get'))
          .map((machine) => machine.id)
          .includes(machineId),
      )
      .toBe(true)
    // Sessions are private to the person who starts them, so the member starts
    // the one they will rename. A shell: the agent logins on this machine are the
    // owner's, and a member may not start an agent on them.
    await rpc(memberContext.request, 'issues.update', {
      id: issue.id,
      patch: { stage: 'in_progress' },
    })
    const { sessionId } = await rpc<{ sessionId: string }>(
      memberContext.request,
      'sessions.create',
      { cwd: repoPath, issueId: issue.id, agentKind: 'shell' },
    )
    await expect
      .poll(
        async () =>
          (
            await rpc<Array<{ sessionId: string }>>(
              memberContext.request,
              'sessions.list',
              undefined,
              'get',
            )
          ).some((session) => session.sessionId === sessionId),
        { timeout: 30_000 },
      )
      .toBe(true)

    const source = new HttpBootstrapSource({
      origin: HTTP,
      streamingFetch: {
        fetch,
        headers: () => ({ cookie: `${LOCAL_DEVICE_SIGN_IN_COOKIE}=${memberToken}` }),
      },
    })
    const memberSlice: Array<{ entity: string; entityId: string }> = []
    for await (const chunk of source.bootstrap()) memberSlice.push(...chunk.changes)
    expect(memberSlice).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entity: 'issueProjection', entityId: issue.id }),
        expect.objectContaining({ entity: 'session', entityId: sessionId }),
      ]),
    )

    await openBareApp(memberPage)
    await expect
      .poll(() => memberPage.evaluate(() => globalThis.__podiumReplicaPath))
      .toBe('kernel')
    await expect
      .poll(() => kernelEntityKeys(memberPage), { timeout: 30_000 })
      .toEqual(
        expect.arrayContaining([
          `${member}:issueProjection:${issue.id}`,
          `${member}:session:${sessionId}`,
        ]),
      )
    await expect
      .poll(() => sidebarText(memberPage), { timeout: 90_000 })
      .toContain('Phase 3 outbox')
    const review = memberPage.getByTestId('outbox-recovery-list')
    const reviewCount = memberPage.getByTestId('sync-item')

    // THE REFUSAL. No grant decides a session write any more: tasks are open to
    // every member and a session answers to its owner alone. What still takes a
    // session away while its owner's page is open is deleting its task. The
    // member does that from their other device (their own request context, not
    // the page), because a person's delete removes only their own sessions.
    // Apply then finds no session this principal owns, and restoring the task
    // makes the same write valid again.
    const restore = async (): Promise<void> => {
      await rpc(memberContext.request, 'issues.restore', { id: issue.id })
      await expect.poll(serverName).not.toBeUndefined()
    }
    // A shell has no row to click in the sidebar or the flight deck, and a restored
    // one has exited, so each round opens it by its session link. The page then
    // stays open from the rename to the recovery.
    const openSession = async (): Promise<void> => {
      const params = new URLSearchParams({ server: RELAY, e2e: '1', pane: sessionId })
      await memberPage.goto(`/workspace?${params}`)
      await workspaceTab(memberPage, sessionId).waitFor({ state: 'visible', timeout: 45_000 })
    }
    const openReview = async (name: string): Promise<void> => {
      if (!(await review.isVisible())) await reviewCount.click()
      await expect(review).toBeVisible()
      await expect(review).toContainText('Couldn’t save this change')
      await expect(review).toContainText(name)
    }
    const expectRecovered = async (): Promise<void> => {
      await expect(review).toBeHidden({ timeout: 30_000 })
      await expect.poll(() => kernelOutboxStates(memberPage)).not.toContain('dead-letter')
    }
    const serverName = async (): Promise<string | undefined> => {
      const sessions = await rpc<Array<{ sessionId: string; name?: string }>>(
        memberContext.request,
        'sessions.list',
        undefined,
        'get',
      )
      const session = sessions.find((candidate) => candidate.sessionId === sessionId)
      return session && (session.name ?? '')
    }
    const parkRefusedRename = async (name: string): Promise<void> => {
      await openSession()
      const submit = /\/trpc\/[^?]*sync\.submit/
      await memberPage.route(submit, (route) => route.abort('internetdisconnected'))
      await renameViaUi(memberPage, sessionId, name)
      await expect(workspaceTab(memberPage, sessionId)).toContainText(name)
      await expect.poll(() => kernelOutboxStates(memberPage)).toContain('queued')
      await rpc(memberContext.request, 'issues.delete', { id: issue.id })
      await expect.poll(serverName).toBeUndefined()
      await memberPage.unroute(submit)
      await memberPage.evaluate(() => window.dispatchEvent(new Event('online')))
      await expect
        .poll(() => kernelOutboxStates(memberPage), { timeout: 60_000 })
        .toContain('dead-letter')
      await expect(reviewCount).toBeVisible({ timeout: 60_000 })
    }

    const retried = `phase3-retry-${Date.now()}`
    await parkRefusedRename(retried)
    await openReview(retried)
    await phase3Shot(memberPage, '01-live-refusal-dead-letter')
    await restore()
    await memberPage.getByTestId('outbox-retry').click()
    await expectRecovered()
    await expect.poll(serverName).toBe(retried)

    const originalEdit = `phase3-edit-original-${Date.now()}`
    const edited = `phase3-edit-recovered-${Date.now()}`
    await parkRefusedRename(originalEdit)
    await openReview(originalEdit)
    await memberPage.getByRole('button', { name: 'Edit', exact: true }).click()
    await memberPage.getByRole('textbox', { name: 'Your text' }).fill(edited)
    await phase3Shot(memberPage, '02-edit-recovery-before-send')
    await restore()
    await memberPage.getByRole('button', { name: 'Send updated', exact: true }).click()
    await expectRecovered()
    await expect.poll(serverName).toBe(edited)

    const discarded = `phase3-discard-${Date.now()}`
    await parkRefusedRename(discarded)
    await openReview(discarded)
    await phase3Shot(memberPage, '03-discard-recovery-before-cancel')
    await memberPage.getByRole('button', { name: 'Discard', exact: true }).click()
    await expectRecovered()
    await restore()
    expect(await serverName()).toBe(edited)
  } finally {
    await memberContext.close()
  }
})
