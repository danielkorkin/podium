import '@podium/client-graph/synced-models'
import { autorun, runInAction } from 'mobx'
import { afterEach, describe, expect, it } from 'vitest'
import { reportAgents } from '../live-fixture'
import { MobxPool } from '../pool'
import { agentWithCoordinator, type NeedsYou, needsYou } from './needs-you'
import { sidebarIssueProgress } from './sidebar'
import { worklistView } from './view-model'

const NOW = Date.parse('2026-11-01T12:00:00Z')
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString()

const task = (id: string, patch: object = {}) => ({
  kind: 'issue',
  id,
  value: {
    id,
    seq: id.length,
    title: id,
    stage: 'in_progress',
    audience: 'human',
    repoPath: '/synthetic',
    deps: [],
    createdAt: at(600),
    updatedAt: at(500),
    ...patch,
  },
})
const agent = (id: string, issueId: string, patch: object = {}) => ({
  kind: 'session',
  id,
  value: {
    sessionId: id,
    issueId,
    cwd: '/synthetic',
    agentKind: 'claude-code',
    status: 'live',
    archived: false,
    activityAt: at(1),
    createdAt: at(600),
    ...patch,
  },
})
const idle = (outcome: 'done' | 'interrupted', since: number) => ({
  agentState: { state: 'idle', since: at(since), outcome },
})
const prompt = (kind: string, since: number) => ({
  agentState: { state: 'blocked', since: at(since), need: { kind } },
})
const errored = (since: number) => ({
  agentState: {
    state: 'error',
    since: at(since),
    error: { class: 'rate_limit', retryable: true },
  },
})
const working = { agentState: { state: 'working', since: at(1) } }
const offer = (since: number) => ({
  offer: { message: 'Ready', createdAt: at(since), actions: [] },
})

const open: MobxPool[] = []
afterEach(() => {
  for (const pool of open.splice(0)) pool.dispose()
})
function pooled(...rows: object[]): MobxPool {
  const pool = new MobxPool({ selectedIssueId: null, coarseNow: NOW })
  reportAgents(pool, () => NOW)
  pool.apply({ type: 'replace', rows: rows as never })
  open.push(pool)
  return pool
}
function read<T>(pool: MobxPool, of: (needs: NeedsYou) => T): T {
  let value!: T
  autorun(() => {
    value = of(needsYou(pool))
  })()
  return value
}
/** Every entry as `who:reason`, in order. */
const list = (pool: MobxPool) =>
  read(pool, (needs) => needs.entries.map((entry) => `${entry.key}:${entry.reason}`))

describe('what needs you', () => {
  it('names each reason and puts the longest wait first', () => {
    const pool = pooled(
      task('t1'),
      task('t2'),
      task('t3'),
      task('t4'),
      task('t5'),
      agent('asks', 't1', prompt('question', 10)),
      agent('permission', 't2', prompt('permission', 30)),
      agent('failed', 't3', errored(20)),
      agent('offers', 't4', { ...idle('done', 90), ...offer(5) }),
      agent('busy', 't5', working),
      agent('finished', 't5', idle('done', 50)),
    )
    expect(list(pool)).toEqual([
      'permission:approve',
      'failed:failed',
      'asks:answer',
      'offers:decide',
    ])
    expect(read(pool, (needs) => needs.entries.map((entry) => entry.sinceMs))).toEqual(
      [30, 20, 10, 5].map((minutes) => NOW - minutes * 60_000),
    )
    expect(read(pool, (needs) => [needs.count, needs.agentCount])).toEqual([4, 4])
  })

  it('approves a plan, and answers a question', () => {
    const pool = pooled(
      task('t1'),
      task('t2'),
      agent('asks', 't1', prompt('question', 9)),
      agent('plans', 't2', prompt('plan', 5)),
    )
    expect(list(pool)).toEqual(['asks:answer', 'plans:approve'])
  })

  it('puts a wait with no known start last, without a start', () => {
    const unknown = {
      agentState: { state: 'blocked', since: '', need: { kind: 'permission' } },
      activityAt: '',
    }
    const pool = pooled(
      task('t1'),
      agent('undated', 't1', unknown),
      task('t2'),
      agent('recent', 't2', prompt('question', 1)),
    )
    expect(read(pool, (needs) => needs.entries.map((entry) => [entry.key, entry.sinceMs]))).toEqual(
      [
        ['recent', NOW - 60_000],
        ['undated', 0],
      ],
    )
  })

  it('counts a task in review whose agent holds the offer once, on the agent', () => {
    const pool = pooled(
      task('held', { stage: 'review' }),
      agent('holder', 'held', { ...idle('done', 9), ...offer(8) }),
      task('bare', { stage: 'review' }),
      agent('quiet', 'bare', idle('done', 7)),
    )
    expect(list(pool).sort()).toEqual(['bare:review', 'holder:review'])
    expect(read(pool, (needs) => [needs.count, needs.agentCount])).toEqual([2, 1])
  })

  it('leaves out a decision that unfinished work still blocks', () => {
    const decision = (blocked: boolean) =>
      pooled(
        task('choose', { type: 'decision', blocked }),
        task('flagged', { needsHuman: true, blocked }),
      )
    expect(list(decision(true))).toEqual([])
    expect(list(decision(false)).sort()).toEqual(['choose:decide', 'flagged:decide'])
  })

  it('does not count a turn the person interrupted, and says who stopped it', () => {
    const pool = pooled(task('t'), agent('halted', 't', idle('interrupted', 4)))
    expect(list(pool)).toEqual([])
    let word = ''
    autorun(() => {
      word = worklistView(pool).knownRow('t')!.statusWord
    })()
    expect(word).toBe('Stopped by you')
  })

  it('leaves out snoozed agents and closed tasks', () => {
    const pool = pooled(
      task('t'),
      agent('later', 't', { ...prompt('question', 4), snoozedUntil: at(-60) }),
      agent('untilMessage', 't', { ...prompt('question', 4), snoozedUntil: null }),
      agent('woke', 't', { ...prompt('question', 4), snoozedUntil: at(1) }),
      task('over', { stage: 'done', closedReason: 'done' }),
      agent('stale', 'over', { ...prompt('question', 4), ...offer(3) }),
    )
    expect(list(pool)).toEqual(['woke:answer'])
  })
})

describe('under a coordinator', () => {
  const epic = (coordinator: object, delegate: object) =>
    pooled(
      task('epic', { coordinatorSessionId: 'lead' }),
      task('child', { parentId: 'epic' }),
      agent('lead', 'epic', coordinator),
      agent('hand', 'child', delegate),
    )

  it('lets only errors and prompts only a person can answer through', () => {
    const quiet = idle('done', 60)
    expect(list(epic(quiet, { ...idle('done', 5), ...offer(5) }))).toEqual([])
    expect(list(epic(quiet, prompt('permission', 5)))).toEqual(['hand:approve'])
    expect(list(epic(quiet, prompt('question', 5)))).toEqual(['hand:answer'])
    expect(list(epic(quiet, errored(5)))).toEqual(['hand:failed'])
  })

  it('counts a delegate normally once the coordinator has ended', () => {
    const ended = { ...idle('done', 60), status: 'exited' }
    expect(list(epic(ended, { ...idle('done', 5), ...offer(5) }))).toEqual(['hand:decide'])
  })

  it('lets a decision or needs-a-person task through once nothing blocks it', () => {
    const quiet = agent('lead', 'epic', idle('done', 60))
    const under = (patch: object) =>
      pooled(
        task('epic', { coordinatorSessionId: 'lead' }),
        task('child', { parentId: 'epic', ...patch }),
        quiet,
      )
    expect(list(under({ type: 'decision' }))).toEqual(['child:decide'])
    expect(list(under({ needsHuman: true, asked: { question: 'Which one?' } }))).toEqual([
      'child:answer',
    ])
    expect(list(under({ type: 'decision', blocked: true }))).toEqual([])
    // A plain review below a coordinator stays the coordinator's.
    expect(list(under({ stage: 'review' }))).toEqual([])
    // The sidebar row says the same.
    const row = worklistView(under({ type: 'decision' })).knownRow('epic')!
    expect(runInAction(() => row.voice.word)).toBe('Needs you · decide')
  })

  it('answers the same for the sub-task opened by itself', () => {
    const offered = { ...idle('done', 5), ...offer(5) }
    const under = epic(idle('done', 60), offered)
    expect(read(under, (needs) => needs.forTask('child'))).toEqual([])
    expect(runInAction(() => agentWithCoordinator(under, 'hand'))).toBe(true)
    const ended = epic({ ...idle('done', 60), status: 'exited' }, offered)
    expect(read(ended, (needs) => needs.forTask('child').map((e) => e.key))).toEqual(['hand'])
    expect(runInAction(() => agentWithCoordinator(ended, 'hand'))).toBe(false)
  })

  it('counts the coordinator normally when it sits on a sub-task', () => {
    const seated = (patch: object, ...more: object[]) =>
      pooled(
        task('epic', { coordinatorSessionId: 'lead' }),
        task('child', { parentId: 'epic' }),
        agent('lead', 'child', patch),
        ...more,
      )
    const said = (pool: MobxPool) => {
      const { entries, child } = read(pool, (needs) => ({
        entries: needs.entries.map((entry) => `${entry.key}:${entry.reason}`),
        child: needs.forTask('child').map((entry) => `${entry.key}:${entry.reason}`),
      }))
      const word = runInAction(() => worklistView(pool).knownRow('epic')!.voice.word)
      const withCoordinator = runInAction(() => agentWithCoordinator(pool, 'lead'))
      return { entries, child, word, withCoordinator }
    }
    for (const [patch, reason] of [
      [prompt('question', 5), 'answer'],
      [{ ...idle('done', 5), ...offer(5) }, 'decide'],
      [errored(5), 'failed'],
    ] as const)
      expect(said(seated(patch))).toEqual({
        entries: [`lead:${reason}`],
        child: [`lead:${reason}`],
        word: `Needs you · ${reason}`,
        withCoordinator: false,
      })
    // Its own agents beside it are still its delegates.
    expect(
      list(seated(idle('done', 5), agent('hand', 'child', { ...idle('done', 5), ...offer(5) }))),
    ).toEqual([])
    // Under another live coordinator it is that one's delegate.
    expect(
      list(
        pooled(
          task('top', { coordinatorSessionId: 'chief' }),
          agent('chief', 'top', idle('done', 60)),
          task('epic', { parentId: 'top', coordinatorSessionId: 'lead' }),
          task('child', { parentId: 'epic' }),
          agent('lead', 'child', { ...idle('done', 5), ...offer(5) }),
        ),
      ),
    ).toEqual([])
  })

  it('counts the coordinator itself', () => {
    expect(list(epic(prompt('question', 5), working))).toEqual(['lead:answer'])
  })
})

describe('reading the list', () => {
  const pool = () =>
    pooled(
      task('one'),
      task('two', { type: 'decision', updatedAt: at(15) }),
      agent('short', 'one', prompt('question', 10)),
      agent('long', 'one', prompt('plan', 20)),
    )

  it('counts the entries of some tasks as the whole list has them', () => {
    const asks = (id: string) => agent(`${id}-agent`, id, offer(10))
    const pool = pooled(
      task('epic'),
      task('child', { parentId: 'epic' }),
      asks('child'),
      task('other'),
      asks('other'),
      task('pinned', { pinned: true }),
      asks('pinned'),
      task('snoozed', { deferUntil: new Date(NOW + 3_600_000).toISOString() }),
      asks('snoozed'),
      task('closed', { stage: 'done', closedAt: at(100) }),
      asks('closed'),
    )
    const ids = ['epic', 'child', 'other', 'pinned', 'snoozed', 'closed']
    const sets = [...ids.map((id) => [id]), ['epic', 'child'], ['epic', 'pinned'], ids, ['gone']]
    for (const set of sets) {
      const wanted = new Set(set)
      const listed = read(
        pool,
        ({ entries }) => entries.filter(({ issueId }) => issueId && wanted.has(issueId)).length,
      )
      expect(
        read(pool, (needs) => needs.countIn(wanted)),
        set.join(),
      ).toBe(listed)
    }
    expect(read(pool, (needs) => needs.countIn(new Set(ids)))).toBe(3)
  })

  it('answers a task, an agent, and what opening the task lands on', () => {
    const p = pool()
    expect(read(p, (needs) => needs.waitingAgents('one'))).toEqual(['long', 'short'])
    expect(read(p, (needs) => needs.forTask('two').map((entry) => entry.reason))).toEqual([
      'decide',
    ])
    expect(read(p, (needs) => needs.forAgent('short')?.reason)).toBe('answer')
    expect(read(p, (needs) => needs.waitingAgents('two'))).toEqual([])
  })

  it('steps to the next one and round again', () => {
    const p = pool()
    const next = (current: object) => read(p, (needs) => needs.next(current)?.key)
    expect(next({})).toBe('long')
    expect(next({ sessionId: 'long' })).toBe('two')
    expect(next({ sessionId: 'elsewhere', issueId: 'two' })).toBe('short')
    expect(next({ sessionId: 'short' })).toBe('long')
    const alone = pooled(task('t'), agent('only', 't', prompt('question', 1)))
    expect(read(alone, (needs) => needs.next({ sessionId: 'only' }))).toBeUndefined()
    expect(read(pooled(task('t')), (needs) => needs.next())).toBeUndefined()
  })

  it('moves when an agent stops needing you', () => {
    const p = pool()
    const seen: number[] = []
    const stop = autorun(() => {
      seen.push(needsYou(p).count)
    })
    p.apply({ type: 'update', rows: [agent('long', 'one', working)] as never })
    stop()
    expect(seen).toEqual([3, 2])
  })
})

describe('an epic has one progress count', () => {
  it('counts tasks, not phases or parents, on the board as in the sidebar', () => {
    const done = { stage: 'done', closedReason: 'done' }
    const pool = pooled(
      task('epic'),
      task('phase1', { parentId: 'epic', type: 'phase', ...done }),
      task('phase2', { parentId: 'epic', type: 'phase' }),
      task('a', { parentId: 'phase1', ...done }),
      task('b', { parentId: 'phase1', ...done }),
      task('c', { parentId: 'phase2' }),
      task('parent', { parentId: 'phase2' }),
      task('leaf', { parentId: 'parent' }),
      task('idea', { parentId: 'phase2', stage: 'proposed' }),
      task('dropped', { parentId: 'phase2', stage: 'done', closedReason: 'cancelled' }),
    )
    let board: unknown, sidebar: unknown
    autorun(() => {
      const model = pool.issueObject('epic')
      board = model.taskProgress
      sidebar = sidebarIssueProgress(model)
    })()
    expect(board).toMatchObject({ total: 4, done: 2 })
    expect(sidebar).toMatchObject({ total: 4, done: 2 })
  })
})
