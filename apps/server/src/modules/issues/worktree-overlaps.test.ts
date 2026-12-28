/**
 * TWO ACTIVE ISSUES THAT CHANGE THE SAME FILES (POD-22), through the production path: a git state
 * refresh, a machine's answer (scripted here), the saved pairs and their records.
 */
import {
  asIssueId,
  asMachineId,
  asSessionId,
  type GitWorktreeChanges,
  type IssueId,
  type IssueOverlapWire,
} from '@podium/model'
import type { GitOverlapRequest } from '@podium/protocol/daemon'
import { normalizeSettings } from '@podium/runtime'
import { fixtureWriteScope } from '@podium/sync/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionStore } from '../../store'
import { TEST_MACHINE_ID } from '../../test-support/machine-id'
import { openTestStore } from '../../test-support/open-test-store'
import { seedRows } from '../../test-support/seed-rows'
import { sessionReadPorts } from '../../test-support/session-facts'
import { type IssueDeps, IssueService } from './service'
import { issueTestPlumbing } from './service/test-plumbing'
import { overlapFacts } from './worktree-overlaps'

const REPO = '/repo'
const NOW = '2026-12-27T00:00:00.000Z'

const opened: SessionStore[] = []
afterEach(async () => {
  for (const store of opened.splice(0)) await store.close().catch(() => {})
})

const changes = (head: string, committed: string[], uncommitted: string[] = []) => ({
  head,
  committed,
  uncommitted,
})

async function harness() {
  const store = await openTestStore(':memory:', TEST_MACHINE_ID)
  opened.push(store)
  await seedRows(store, async () => await store.repos.addRepo(REPO, TEST_MACHINE_ID))
  /** What each worktree's machine reports. */
  const reports = new Map<string, GitWorktreeChanges>()
  /** The files git finds in conflict; `null` when the machine lacks a commit. */
  const git: { conflicts: string[] | null; ours?: string[]; theirs?: string[]; down?: boolean } = {
    conflicts: [],
  }
  const gitOverlap = vi.fn(async (request: GitOverlapRequest) => {
    if (git.down) throw new Error('the machine is away')
    return {
      pairs: request.pairs.map(({ paths }) =>
        git.conflicts === null
          ? null
          : {
              ours: git.ours ?? paths,
              theirs: git.theirs ?? paths,
              conflicts: git.conflicts.filter((path) => paths.includes(path)),
            },
      ),
      generated: [],
    }
  })
  const deps: IssueDeps = {
    resolveMachine: async () => TEST_MACHINE_ID,
    store,
    ...sessionReadPorts(() => []),
    getSettings: async () => normalizeSettings({ sessionDefaults: { agent: 'claude-code' } }),
    spawnSession: vi.fn(async () => ({ sessionId: asSessionId('s1'), machine: 'm' })),
    readRepo: vi.fn(async () => ({ ok: true, output: '' })) as unknown as IssueDeps['readRepo'],
    ...issueTestPlumbing(() => {}, { store }),
    gitState: async ({ cwd }) => {
      const reported = reports.get(cwd)
      return {
        state: { updatedAt: NOW, branch: 'issue', shared: false, dirtyFiles: 0 },
        ...(reported ? { changes: reported } : {}),
      }
    },
    gitOverlap,
    setSessionArchived: vi.fn(),
    now: () => NOW,
  }
  const svc = await IssueService.create(deps)
  const edit = async (id: IssueId, patch: Record<string, unknown>) => {
    const row = await store.issues.getIssue(id)
    if (!row) throw new Error(`no row for ${id}`)
    await seedRows(store, () => store.issues.upsertIssue(fixtureWriteScope(), { ...row, ...patch }))
  }
  const issue = async (title: string, patch: Record<string, unknown> = {}): Promise<IssueId> => {
    const { id } = await svc.crud.create(svc.reports.store.serverWriter, {
      repoPath: REPO,
      title,
      startNow: false,
    })
    await edit(asIssueId(id), {
      worktreePath: `${REPO}/${title}`,
      branch: `issue/${title}`,
      stage: 'in_progress',
      ...patch,
    })
    return asIssueId(id)
  }
  const report = async (id: IssueId, change: GitWorktreeChanges) => {
    const path = (await store.issues.getIssue(id))?.worktreePath
    reports.set(path ?? '', change)
    await svc.gitWorkflow.refreshGitState(id)
  }
  const of = async (id: IssueId): Promise<IssueOverlapWire[]> =>
    store.issues.overlaps.ofIssues([id])
  const ended = async (id: IssueId) =>
    svc.gitWorkflow.clearEndedOverlaps({ kind: 'issueProjection', ids: [id] })
  return { store, svc, git, gitOverlap, issue, edit, report, of, ended }
}

describe('worktree overlaps', () => {
  it('names each issue and the files on the other, and says which would conflict', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    h.git.conflicts = ['src/two.ts']
    await h.report(a, changes('head-a', ['src/one.ts', 'src/two.ts', 'src/mine.ts']))
    expect(h.gitOverlap).not.toHaveBeenCalled()
    await h.report(b, changes('head-b', ['src/one.ts', 'src/two.ts', 'bun.lock']))

    const facts = {
      files: [
        { path: 'src/two.ts', conflict: true },
        { path: 'src/one.ts', conflict: false },
      ],
      fileCount: 2,
      generatedCount: 0,
      merge: 'conflict',
      cut: false,
      updatedAt: NOW,
    }
    expect(await h.of(a)).toEqual([{ issueId: a, otherIssueId: b, ...facts }])
    expect(await h.of(b)).toEqual([{ issueId: b, otherIssueId: a, ...facts }])
    expect(h.gitOverlap).toHaveBeenCalledTimes(1)
  })

  it('reports them to `issue show`, never naming an issue the reader may not read', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    const reader = (hidden?: IssueId) => ({
      viewer: () => null,
      mayRead: (id: string) => id !== hidden,
    })
    expect(await h.svc.reports.overlapsOf(a, reader())).toMatchObject([
      { issue: { id: b, title: 'b' }, files: [{ path: 'x.ts' }], merge: 'clean' },
    ])
    expect(await h.svc.reports.overlapsOf(a, reader(b))).toEqual([])
  })

  it('asks git nothing again for a report it already compared', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    expect(h.gitOverlap).toHaveBeenCalledTimes(1)
  })

  it('clears both sides when the files are no longer shared', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    expect(await h.of(a)).toHaveLength(1)
    await h.report(b, changes('head-b2', ['y.ts']))
    expect([await h.of(a), await h.of(b)]).toEqual([[], []])
  })

  it.each([
    ['landed', { landedAt: NOW }],
    ['done', { stage: 'done' }],
    ['archived', { archived: true }],
    ['without a worktree', { worktreePath: null }],
  ])('clears both sides when one issue is %s', async (_name, patch) => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    await h.ended(b)
    expect(await h.of(a)).toHaveLength(1)
    await h.edit(b, patch)
    await h.ended(b)
    expect([await h.of(a), await h.of(b)]).toEqual([[], []])
    // The one still active is not compared with it again.
    await h.report(a, changes('head-a2', ['x.ts']))
    expect(await h.of(a)).toEqual([])
  })

  it('keeps an issue in review: it has not landed', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a', { stage: 'review' }), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    expect(await h.of(b)).toHaveLength(1)
  })

  it('says "same file" and nothing of a conflict when a commit is on another machine', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a', { machineId: asMachineId('elsewhere') }), await h.issue('b')]
    h.git.conflicts = null
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, changes('head-b', ['x.ts']))
    expect(await h.of(b)).toMatchObject([{ files: [{ path: 'x.ts' }], merge: 'unknown' }])
    expect((await h.of(b))[0]?.files[0]).not.toHaveProperty('conflict')
  })

  it('shows the shared files when the machine is away, and asks again at the next report', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    h.git.down = true
    await h.report(b, changes('head-b', ['x.ts']))
    expect(await h.of(a)).toMatchObject([{ merge: 'unknown' }])
    h.git.down = false
    await h.report(b, changes('head-b', ['x.ts']))
    expect(await h.of(a)).toMatchObject([{ merge: 'clean' }])
  })

  it('never compares two issues that share one worktree', async () => {
    const h = await harness()
    const same = { worktreePath: `${REPO}/same` }
    const [a, b] = [await h.issue('a', same), await h.issue('b', same)]
    await h.report(a, changes('head', ['x.ts']))
    await h.report(b, changes('head', ['x.ts']))
    expect(await h.of(a)).toEqual([])
  })

  it('stays quiet for lock files and generated files alone', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['bun.lock']))
    await h.report(b, changes('head-b', ['bun.lock']))
    expect(await h.of(a)).toEqual([])
    expect(h.gitOverlap).not.toHaveBeenCalled()
  })

  it('says a comparison was cut when a worktree changes too many files, seen or not', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await h.report(a, changes('head-a', ['x.ts']))
    await h.report(b, { ...changes('head-b', ['y.ts']), cut: true })
    expect(await h.of(a)).toMatchObject([{ files: [], fileCount: 0, merge: 'unknown', cut: true }])
    expect(h.gitOverlap).not.toHaveBeenCalled()
    // A shared file git found clean does not make the rest clean.
    await h.report(b, { ...changes('head-b', ['x.ts']), cut: true })
    expect(await h.of(a)).toMatchObject([{ fileCount: 1, merge: 'unknown', cut: true }])
    await h.report(b, changes('head-b2', ['y.ts']))
    expect(await h.of(a)).toEqual([])
  })

  it('writes both directions when both worktrees report at once', async () => {
    const h = await harness()
    const [a, b] = [await h.issue('a'), await h.issue('b')]
    await Promise.all([
      h.report(a, changes('head-a', ['x.ts'])),
      h.report(b, changes('head-b', ['x.ts'])),
    ])
    expect([(await h.of(a)).length, (await h.of(b)).length]).toEqual([1, 1])
  })
})

describe('overlapFacts', () => {
  const none = new Set<string>()
  const pair = (theirs: GitWorktreeChanges, paths: string[]) => ({
    other: { changes: theirs },
    paths,
  })

  it('finds nothing in work one issue already contains from the other', () => {
    const answer = { ours: ['x.ts'], theirs: [], conflicts: [] }
    expect(
      overlapFacts(changes('a', ['x.ts']), pair(changes('b', ['x.ts']), ['x.ts']), answer, none),
    ).toBeUndefined()
  })

  it('does not call a pair clean while a shared file has uncommitted edits', () => {
    const answer = { ours: ['x.ts'], theirs: ['x.ts'], conflicts: [] }
    expect(
      overlapFacts(
        changes('a', ['x.ts'], ['x.ts']),
        pair(changes('b', ['x.ts']), ['x.ts']),
        answer,
        none,
      ),
    ).toMatchObject({ files: [{ path: 'x.ts' }], merge: 'unknown' })
  })

  it('counts lock and generated files beside the written ones', () => {
    const paths = ['x.ts', 'marked.ts', 'bun.lock']
    expect(
      overlapFacts(
        changes('a', paths),
        pair(changes('b', paths), paths),
        null,
        new Set(['marked.ts']),
      ),
    ).toMatchObject({ files: [{ path: 'x.ts' }], fileCount: 1, generatedCount: 2 })
  })
})
