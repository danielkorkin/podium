import type { IssueId, SessionId } from '@podium/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionRegistry } from './live/relay'
import { attachHostDaemon } from './test-support/host-daemon'
import { endCommandAsMachine } from './test-support/machine-command-end'
import { openTestStore } from './test-support/open-test-store'
import { openParkCommands } from './test-support/park-commands'
import { runStarted } from './test-support/session-run'

// Issue archive → session cascade (issue #133), through the REAL relay wiring
// (IssueService's setSessionArchived hook → SessionRegistry.setArchived). Archiving
// an issue must archive its member sessions so the sidebar doesn't keep a bare,
// session-less WORKTREE row where the issue used to be.

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const reg of registries.splice(0)) await reg.dispose()
})

async function regWithDaemon() {
  const store = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  await attachHostDaemon(reg, () => {}, { repos: ['/repo'] })
  return reg
}

describe('issue archive cascades to member sessions (real relay #133)', () => {
  it('archiving an issue archives every attached session', async () => {
    const reg = await regWithDaemon()
    const issue = await reg.issues.crud.create(reg.issues.reports.store.serverWriter, {
      repoPath: '/repo',
      title: 'Real work',
      startNow: false,
    })
    await reg.issues.crud.update(reg.issues.reports.store.serverWriter, issue.id, {
      worktreePath: '/repo/wt',
    })
    const a = (
      await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/repo/wt',
        issueId: issue.id,
      })
    ).sessionId
    await runStarted(reg, a)
    const b = (
      await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/repo/wt',
        issueId: issue.id,
      })
    ).sessionId
    await runStarted(reg, b)
    expect(
      (await reg.live.sessions.listSessions(undefined, 'rpc')).filter((s) => s.archived),
    ).toHaveLength(0)

    await reg.issues.attention.archive(reg.issues.reports.store.serverWriter, issue.id)
    for (const id of [a, b]) {
      expect((await reg.sessionStore.sessions.getSession(id))?.archived).toBe(true)
      await reg.sessionFollower.catchUp(id)
    }

    const archived = new Set(
      (await reg.live.sessions.listSessions(undefined, 'rpc'))
        .filter((s) => s.archived)
        .map((s) => s.sessionId),
    )
    expect(archived.has(a)).toBe(true)
    expect(archived.has(b)).toBe(true)
    // The issue itself is archived (and, being a real issue, not reaped).
    expect((await reg.issues.reports.get(issue.id))?.archived).toBe(true)
  })

  it('frees the checkout too, after parking the agents standing in it (POD-567)', async () => {
    // Archive parks the rows synchronously, then the machine must confirm its
    // park before a worktree removal can be queued (POD-8069). The real end
    // handler must ask for the free; a setSessionArchived spy cannot prove it.
    const reg = await regWithDaemon()
    const issue = await reg.issues.crud.create(reg.issues.reports.store.serverWriter, {
      repoPath: '/repo',
      title: 'Real work',
      startNow: false,
    })
    await reg.issues.crud.update(reg.issues.reports.store.serverWriter, issue.id, {
      worktreePath: '/repo/wt',
      branch: 'issue/real-work',
    })
    const s = (
      await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/repo/wt',
        issueId: issue.id,
      })
    ).sessionId
    await runStarted(reg, s)

    // The fixture daemon has spawned; bind it so its run ends before the park/free sequence.
    await reg.gateway.routeDaemonFrame(reg.sessionStore.hostMachine!.id, {
      type: 'bind',
      sessionId: s,
      cmd: 'claude',
      cwd: '/repo/wt',
      agentKind: 'claude-code',
      geometry: { cols: 80, rows: 24 },
    })

    await reg.issues.attention.archive(reg.issues.reports.store.serverWriter, issue.id)
    expect((await reg.sessionStore.sessions.getSession(s))?.archived).toBe(true)
    await reg.sessionFollower.catchUp(s)

    const parked = (await reg.live.sessions.listSessions(undefined, 'rpc')).find(
      (x) => x.sessionId === s,
    )
    expect(parked?.archived).toBe(true)
    expect(parked?.status === 'hibernated' || parked?.status === 'exited').toBe(true)
    const parks = await openParkCommands(reg.sessionStore, s)
    expect(parks).toHaveLength(1)
    const openFrees = () =>
      reg.sessionStore.machineCommands.openOfKind(reg.sessionStore.hostMachine!.id, 'worktree.free')
    expect(await openFrees()).toEqual([])
    for (const id of parks) await endCommandAsMachine(reg.sessionStore, id, { state: 'succeeded' })
    await vi.waitFor(async () => expect(await openFrees()).toHaveLength(1))
    // The free is one machine command for the worktree's machine (POD-8069); the server asks
    // the machine nothing over a request of its own (POD-8067).
    const frees = await openFrees()
    expect(frees.map((free) => JSON.parse(free.bodyJson).worktreePath)).toEqual(['/repo/wt'])
    // The branch is what makes this reversible — resume rebuilds the checkout from it.
    expect((await reg.issues.reports.get(issue.id))?.branch).toBe('issue/real-work')
  })

  it('un-archiving the issue leaves the sessions archived (no cascade back)', async () => {
    const reg = await regWithDaemon()
    const issue = await reg.issues.crud.create(reg.issues.reports.store.serverWriter, {
      repoPath: '/repo',
      title: 'Real work',
      startNow: false,
    })
    const s = (
      await reg.live.sessions.createSession({
        agentKind: 'claude-code',
        cwd: '/repo',
        issueId: issue.id,
      })
    ).sessionId
    await runStarted(reg, s)
    await reg.issues.attention.archive(reg.issues.reports.store.serverWriter, issue.id)
    expect((await reg.sessionStore.sessions.getSession(s))?.archived).toBe(true)
    await reg.sessionFollower.catchUp(s)
    await reg.issues.crud.update(reg.issues.reports.store.serverWriter, issue.id, {
      archived: false,
    })
    expect(
      (await reg.live.sessions.listSessions(undefined, 'rpc')).find((x) => x.sessionId === s)
        ?.archived,
    ).toBe(true)
  })
})

describe('putting work away stops the sessions it started (POD-279)', () => {
  type Reg = Awaited<ReturnType<typeof regWithDaemon>>
  const issueIn = async (reg: Reg, title: string, parentId?: IssueId) =>
    await reg.issues.crud.create(reg.issues.reports.store.serverWriter, {
      repoPath: '/repo',
      title,
      startNow: false,
      ...(parentId ? { parentId } : {}),
    })
  const start = async (reg: Reg, issueId?: IssueId, parent?: SessionId) => {
    const { sessionId } = await reg.live.sessions.createSession({
      agentKind: 'claude-code',
      cwd: '/repo',
      ...(issueId ? { issueId } : {}),
      ...(parent ? { spawnedBy: `session:${parent}` } : {}),
    })
    await runStarted(reg, sessionId)
    return sessionId
  }
  const running = async (reg: Reg, id: SessionId) =>
    ['live', 'starting'].includes((await reg.sessionStore.sessions.getSession(id))?.status ?? '')
  const ownerOf = async (reg: Reg, id: IssueId) => {
    const owner = (await reg.issues.reports.store.rowOrThrow(id)).ownerUserId
    if (!owner) throw new Error('the fixture issue has no owner')
    return owner
  }

  /** A closed task with a sub-task, and a tree of sessions, all running. */
  async function tree() {
    const reg = await regWithDaemon()
    const w = reg.issues.reports.store.serverWriter
    const task = await issueIn(reg, 'Task')
    const sub = await issueIn(reg, 'Sub-task', task.id)
    const other = await issueIn(reg, 'Other open task')
    await reg.issues.crud.close(w, task.id)
    // Resumed after the close, which is how a finished task still has a running agent.
    const lead = await start(reg, task.id)
    const onSub = await start(reg, sub.id, lead)
    const loose = await start(reg, undefined, lead)
    const deep = await start(reg, undefined, loose)
    const elsewhere = await start(reg, other.id, lead)
    const unrelated = await start(reg)
    return { reg, w, task, sub, lead, onSub, loose, deep, elsewhere, unrelated }
  }

  it('a tuck parks the whole tree, resumable, and spares work on another open task', async () => {
    const t = await tree()
    await t.reg.issues.attention.setIssueTucked(
      t.w,
      t.task.id,
      true,
      await ownerOf(t.reg, t.task.id),
      { stopSessions: true },
    )
    for (const id of [t.lead, t.onSub, t.loose, t.deep]) {
      expect(await running(t.reg, id)).toBe(false)
      expect((await t.reg.sessionStore.sessions.getSession(id))?.archived).toBe(false)
      expect(await openParkCommands(t.reg.sessionStore, id)).toHaveLength(1)
    }
    expect(await running(t.reg, t.elsewhere)).toBe(true)
    expect(await running(t.reg, t.unrelated)).toBe(true)
  })

  it("a repeated tuck, and an agent's tuck, stop nothing", async () => {
    const t = await tree()
    const owner = await ownerOf(t.reg, t.task.id)
    const tuck = async (stopSessions: boolean) =>
      await t.reg.issues.attention.setIssueTucked(t.w, t.task.id, true, owner, { stopSessions })
    await tuck(false)
    expect(await running(t.reg, t.lead)).toBe(true)
    await tuck(true)
    expect(await running(t.reg, t.lead)).toBe(true)
  })

  it('an archive of the task stops the sessions started outside it too', async () => {
    const t = await tree()
    await t.reg.issues.attention.archive(t.w, t.task.id)
    for (const id of [t.lead, t.onSub, t.loose, t.deep])
      expect(await running(t.reg, id)).toBe(false)
    expect(await running(t.reg, t.elsewhere)).toBe(true)
    expect(await running(t.reg, t.unrelated)).toBe(true)
  })

  it('an archived session takes the ones it started with it, when a person asked', async () => {
    const t = await tree()
    const columns = t.reg.services.sessionColumns
    await columns.setArchived(t.w, t.lead, true)
    expect(await running(t.reg, t.loose)).toBe(true)
    await columns.setArchived(t.w, t.lead, true, { withSpawned: true })
    for (const id of [t.onSub, t.loose, t.deep]) expect(await running(t.reg, id)).toBe(false)
    expect(await running(t.reg, t.elsewhere)).toBe(true)
  })
})
