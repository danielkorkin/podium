/** THE GIT FAMILY OF MONITORS (POD-159) on real rows, its jobs and reactions run by hand. */
import {
  asIssueId,
  asMachineId,
  asSessionId,
  asUserId,
  firstAdminMemberId,
  type IssueTestRun,
  type MachineId,
  type SessionId,
  type UserId,
} from '@podium/model'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionRegistry } from './live/relay'
import { GitRefWatch } from './modules/issues/git-ref-watch'
import { saveTestRun } from './modules/issues/test-state'
import { jobKinds } from './modules/jobs/kinds'
import { MONITOR_GIT_JOB, MONITOR_LOCK_EXPIRY_JOB } from './modules/monitors/git-job-refs'
import './modules/monitors/git-jobs'
import type { SessionStore, Subscription } from './store'
import { runJobNow } from './test-support/jobs'
import { addMachine, addMember } from './test-support/member-machine-fixture'
import { openTestStore } from './test-support/open-test-store'
import { scheduledReactions } from './test-support/reactions'
import { followUpSessionRow } from './test-support/session-follow-ups'
import { seedSessionRow } from './test-support/session-row-seed'

const registries: SessionRegistry[] = []
afterEach(async () => {
  for (const r of registries.splice(0)) await r.dispose()
})

const ORIGIN = 'https://git.example.com/team/project.git'
const HOUR = 60 * 60_000
const iso = (ms: number) => new Date(ms).toISOString()

async function fixture() {
  const store: SessionStore = await openTestStore(':memory:')
  const reg = await SessionRegistry.create(store, undefined, { instanceId: 'default' })
  registries.push(reg)
  const here = store.hostMachine!.id
  const me = firstAdminMemberId()
  const { services } = reg
  const writer = services.away.writer
  await store.repos.addRepo('/r', here, ORIGIN)
  const repoId = await store.repos.resolveRepoIdForPath('/r', here)

  let made = 0
  const session = async (ownerUserId: UserId = me, machineId: MachineId = here) => {
    const id = asSessionId(`s-${++made}`)
    await writer.commit({
      write: async (scope) =>
        await seedSessionRow(store, scope, {
          ...followUpSessionRow(id, machineId, ownerUserId),
          cwd: '/r',
          status: 'live',
        }),
    })
    return id
  }
  const run = async (kind: string, key: string) =>
    await runJobNow(store.database, jobKinds, {
      kind,
      workspace: store.workspaceId,
      key,
      services: async () => services,
    })
  const runAll = async (kind: string) => {
    const jobs = await store.database.jobs.ofKind(store.workspaceId, kind)
    for (const job of jobs) await run(kind, job.key)
    return jobs.length
  }
  const watch = new GitRefWatch({ store, refresh: async () => {} })
  const watched = async (machineId: MachineId) =>
    await store.gitWatch.writeList(
      machineId,
      1,
      { refs: JSON.stringify([{ repoPath: '/r', ref: 'main' }]), pulls: '[]' },
      1,
    )
  await store.transact(async () => await watched(here))

  return {
    store,
    here,
    me,
    services,
    writer,
    repoId,
    session,
    watched,
    task: async (title: string) =>
      await services.issues.crud.create(writer, {
        repoPath: '/r',
        title,
        startNow: false,
        ownerUserId: me,
      } as never),
    monitor: async (
      subscriberId: string,
      event: string,
      over: Partial<Subscription> = {},
    ): Promise<Subscription> =>
      await services.issues.attention.subscriptionAdd(writer, {
        subscriberKind: 'session',
        subscriberId,
        event,
        sourceKind: 'repo',
        sourceRef: repoId,
        groupMs: 0,
        ...over,
      }),
    texts: async (monitor: Subscription) =>
      (await store.monitorNotices.recent(monitor.id, 10)).map((n) => n.text),
    /** A machine says where its `main` is. */
    tip: async (tip: string, machineId: MachineId = here) =>
      await store.transact(
        async () => await watch.applyTip(machineId, { repoPath: '/r', ref: 'main', tip }),
      ),
    runGit: async () => await runAll(MONITOR_GIT_JOB.kind),
    expireLocks: async () => await runAll(MONITOR_LOCK_EXPIRY_JOB.kind),
    react: async () => {
      for (const job of await scheduledReactions(store))
        if (job.kind.includes('monitors.')) await run(job.kind, job.key)
    },
    lock: async (holderSessionId: SessionId | null, acquiredAt: number, expiresAt: number) =>
      await store.locks.upsertLock({
        repoId,
        name: 'merge:main',
        holderSessionId,
        holderIssueId: null,
        holderLabel: 'someone',
        note: null,
        acquiredAt: iso(acquiredAt),
        expiresAt: iso(expiresAt),
      }),
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>

/** One monitor for each way of being off. */
const offOnes = async (f: Fixture, event: string, over: Partial<Subscription> = {}) => {
  const watcher = await f.session()
  const removed = await f.monitor(watcher, event, over)
  await f.services.issues.attention.subscriptionRemove(f.writer, removed.id)
  const paused = await f.monitor(watcher, event, over)
  await f.services.issues.attention.subscriptionSetEnabled(f.writer, paused.id, false)
  return [
    removed,
    paused,
    await f.monitor(watcher, event, { ...over, expiresAt: iso(Date.now() - 1_000) }),
  ]
}

const expectSilent = async (f: Fixture, monitors: readonly Subscription[]) => {
  for (const monitor of monitors) expect(await f.texts(monitor)).toEqual([])
}

describe('branch.moved', () => {
  it('tells every move once, also one back to an earlier commit', async () => {
    const f = await fixture()
    const watcher = await f.session()
    const main = await f.monitor(watcher, 'branch.moved', { filter: { branch: 'main' } })
    const dev = await f.monitor(watcher, 'branch.moved', { filter: { branch: 'dev' } })
    const off = await offOnes(f, 'branch.moved')
    await f.tip('aaaaaaaaaaaaaaaa')
    expect(await f.runGit()).toBe(0)
    await f.tip('bbbbbbbbbbbbbbbb')
    await f.tip('bbbbbbbbbbbbbbbb')
    const [job] = await f.store.database.jobs.ofKind(f.store.workspaceId, MONITOR_GIT_JOB.kind)
    expect(await f.runGit()).toBe(1)
    expect(await f.texts(main)).toEqual(['Branch main of r moved to bbbbbbbbbb'])
    // The same job again, after a crash.
    await f.store.database.jobs.schedule({
      workspace: f.store.workspaceId,
      kind: job!.kind,
      key: job!.key,
      lane: MONITOR_GIT_JOB.lane,
      dueAt: 0,
      payloadJson: job!.payloadJson,
    })
    expect(await f.runGit()).toBe(1)
    expect(await f.texts(main)).toHaveLength(1)
    await f.tip('aaaaaaaaaaaaaaaa')
    await f.tip('cccccccccccccccc')
    expect(await f.runGit()).toBe(2)
    expect(await f.texts(main)).toHaveLength(3)
    await expectSilent(f, [dev, ...off])
  })

  it('tells nothing to a member whose session is on another machine of the same repository', async () => {
    const f = await fixture()
    const other = asUserId('other-member')
    const theirs = asMachineId('00000000-0000-4000-8000-00000000000b')
    await addMember(f.store, other, 'member')
    await addMachine(f.store, theirs, other)
    await f.store.repos.addRepo('/r', theirs, ORIGIN)
    await f.store.transact(async () => await f.watched(theirs))
    const mine = await f.monitor(await f.session(), 'branch.moved')
    const others = await f.monitor(await f.session(other, theirs), 'branch.moved')
    expect(others.sourceRef).toBe(mine.sourceRef)
    await f.tip('aaaaaaaaaaaaaaaa')
    await f.tip('bbbbbbbbbbbbbbbb')
    await f.runGit()
    expect(await f.texts(mine)).toHaveLength(1)
    expect(await f.texts(others)).toEqual([])
    await f.tip('aaaaaaaaaaaaaaaa', theirs)
    await f.tip('dddddddddddddddd', theirs)
    await f.runGit()
    expect(await f.texts(mine)).toHaveLength(1)
    expect(await f.texts(others)).toEqual(['Branch main of r moved to dddddddddd'])
  })
})

describe('lock.freed', () => {
  it('tells each end of a lease once: a release, and not to the one that released', async () => {
    const f = await fixture()
    const [watcher, holder] = [await f.session(), await f.session()]
    const seen = await f.monitor(watcher, 'lock.freed', { filter: { lock: 'merge:main' } })
    const other = await f.monitor(watcher, 'lock.freed', { filter: { lock: 'deploy' } })
    const own = await f.monitor(holder, 'lock.freed')
    const off = await offOnes(f, 'lock.freed')
    const now = Date.now()
    for (const taken of [now, now + 1]) {
      await f.lock(holder, taken, now + HOUR)
      await f.store.locks.deleteLock(f.repoId, 'merge:main')
    }
    // Nothing was held: nothing was freed.
    await f.store.locks.deleteLock(f.repoId, 'merge:main')
    expect(await f.runGit()).toBe(2)
    expect(await f.texts(seen)).toEqual(Array(2).fill('Lock merge:main is free'))
    await expectSilent(f, [other, own, ...off])
  })

  it('tells of a lease that ran out, once, though nobody asks for the lock', async () => {
    const f = await fixture()
    const seen = await f.monitor(await f.session(), 'lock.freed')
    const now = Date.now()
    await f.lock(null, now - HOUR, now + HOUR)
    await f.expireLocks()
    expect(await f.texts(seen)).toEqual([])
    // Still scheduled, for the end of the lease.
    expect(
      (await f.store.database.jobs.ofKind(f.store.workspaceId, MONITOR_LOCK_EXPIRY_JOB.kind))
        .length,
    ).toBe(1)
    await f.store.locks.renewLock(f.repoId, 'merge:main', null, iso(now - 1_000))
    await f.expireLocks()
    // The next caller sweeps the same lease away.
    await f.store.locks.deleteLock(f.repoId, 'merge:main')
    await f.runGit()
    expect(await f.texts(seen)).toEqual(['Lock merge:main is free (its time ran out)'])
  })

  it('saves no job while nobody watches, and hears the end of a lease taken before', async () => {
    const f = await fixture()
    const jobs = async () =>
      (
        await Promise.all(
          [MONITOR_GIT_JOB, MONITOR_LOCK_EXPIRY_JOB].map((job) =>
            f.store.database.jobs.ofKind(f.store.workspaceId, job.kind),
          ),
        )
      ).flat().length
    const now = Date.now()
    await f.tip('aaaaaaaaaaaaaaaa')
    await f.tip('bbbbbbbbbbbbbbbb')
    await f.lock(null, now, now + HOUR)
    await f.store.locks.deleteLock(f.repoId, 'merge:main')
    await f.lock(null, now + 1, now + HOUR)
    expect(await jobs()).toBe(0)
    const seen = await f.monitor(await f.session(), 'lock.freed')
    expect(await jobs()).toBe(1)
    // Off again: the job ends and does not come back.
    const { attention } = f.services.issues
    await attention.subscriptionSetEnabled(f.writer, seen.id, false)
    await f.expireLocks()
    expect(await jobs()).toBe(0)
    await attention.subscriptionSetEnabled(f.writer, seen.id, true)
    expect(await jobs()).toBe(1)
  })

  it('is not free while a running session waits for it', async () => {
    const f = await fixture()
    const seen = await f.monitor(await f.session(), 'lock.freed')
    const waiter = await f.session()
    const now = Date.now()
    await f.lock(null, now - HOUR, now - 1_000)
    await f.store.locks.enqueueWaiter({
      repoId: f.repoId,
      name: 'merge:main',
      sessionId: waiter,
      issueId: null,
      label: 'waiter',
      ttlSeconds: 60,
      note: null,
      enqueuedAt: iso(now),
    })
    await f.expireLocks()
    expect(await f.texts(seen)).toEqual([])
  })
})

describe('issue.landed and issue.tests', () => {
  const testRun = (id: string, outcome: IssueTestRun['outcome']): IssueTestRun => ({
    id,
    outcome,
    counts: { passed: 12, failed: outcome === 'failed' ? 2 : 0, skipped: 0 },
    failures: [],
    results: [],
    endedAt: iso(Date.now()),
  })

  it('tells a landing once, on the task and on its repository', async () => {
    const f = await fixture()
    const [task, other] = [await f.task('Ship it'), await f.task('Other')]
    const watcher = await f.session()
    const onTask = (id: string) => ({ sourceKind: 'issue' as const, sourceRef: id })
    const seen = await f.monitor(watcher, 'issue.landed', onTask(task.id))
    const repo = await f.monitor(watcher, 'issue.landed')
    const quiet = [
      await f.monitor(watcher, 'issue.landed', onTask(other.id)),
      ...(await offOnes(f, 'issue.landed', onTask(task.id))),
    ]
    await f.services.issues.gitWorkflow.finishLanding(task.id, 'abcdef0123456789')
    await f.react()
    // Other changes of the landed task are no landing.
    await f.services.issues.crud.update(f.writer, task.id, { title: 'Shipped' })
    await f.react()
    for (const monitor of [seen, repo]) {
      const texts = await f.texts(monitor)
      expect(texts).toHaveLength(1)
      expect(texts[0]).toContain('"Ship it" landed on main (abcdef0123)')
    }
    await expectSilent(f, quiet)
  })

  it('tells each test run once, by its outcome, and not that the code changed since', async () => {
    const f = await fixture()
    const task = await f.task('Tested')
    const watcher = await f.session()
    const on = { sourceKind: 'issue' as const, sourceRef: task.id }
    const all = await f.monitor(watcher, 'issue.tests', on)
    const failed = await f.monitor(watcher, 'issue.tests:failed', on)
    const off = await offOnes(f, 'issue.tests', on)
    const id = asIssueId(task.id)
    const save = async (run: IssueTestRun) => {
      await f.writer.commit({
        write: async (scope) => await saveTestRun(f.store, scope, id, run, iso(Date.now())),
      })
      await f.react()
    }
    await save(testRun('run-1', 'passed'))
    await save(testRun('run-2', 'failed'))
    const state = await f.store.issues.tests.get(id)
    await f.writer.commit({
      write: async (scope) => await f.store.issues.tests.save(scope, { ...state!, stale: true }),
    })
    await f.react()
    const texts = await f.texts(all)
    expect(texts).toHaveLength(2)
    expect(texts.join()).toContain('passed (0 failed, 12 passed)')
    expect(await f.texts(failed)).toEqual([expect.stringContaining('failed (2 failed, 12 passed)')])
    await expectSilent(f, off)
  })
})
