/** The daemon's watch over pull requests with auto-fix on, with a scripted GitHub. */
import { GIT_WATCHED_REFS_SETTING_KEY, type WatchedPull } from '@podium/protocol/daemon'
import { afterEach, expect, it, vi } from 'vitest'
import type { PullOutcome } from '../github-read'
import { createPullWatch, PULL_REST_LIMIT_MS, type PullWatch } from './pulls'

const MACHINE = 'machine-1'
const pull: WatchedPull = {
  issueId: 'i1',
  repoPath: '/repo',
  url: 'https://github.com/acme/widgets/pull/7',
  since: 's1',
}
const failing = [{ name: 'test', state: 'failing' as const, url: 'https://ci.example.test/1' }]
const at = (outcome: PullOutcome['outcome'], over: Partial<PullOutcome> = {}): PullOutcome => ({
  outcome,
  commit: 'c1',
  branch: 'issue/1',
  fromFork: false,
  stands: { state: outcome === 'ended' ? 'merged' : 'open', at: '2026-12-29T12:00:00.000Z' },
  failing: outcome === 'failing' ? failing : [],
  ...over,
})

const watches: PullWatch[] = []
afterEach(() => {
  for (const watch of watches.splice(0)) watch.close()
  vi.useRealTimers()
})

function harness() {
  let pulls: WatchedPull[] = []
  let clock = 0
  let stands: PullOutcome | undefined
  const read = vi.fn(async () => stands)
  const readFailed = vi.fn(async () => [{ name: 'test', url: null, log: 'Error' }])
  const outcomes = { set: vi.fn(), retain: vi.fn() }
  const watch = createPullWatch({
    settings: {
      currentSetting: (scope, id, key) =>
        scope === 'machine' && id === MACHINE && key === GIT_WATCHED_REFS_SETTING_KEY
          ? { revision: 1, value: { refs: [], pulls }, actedOnRevision: 1 }
          : undefined,
    },
    machineId: () => MACHINE,
    outcomes,
    read,
    readFailed,
    now: () => clock,
  })
  watches.push(watch)
  return {
    read,
    readFailed,
    outcomes,
    watch,
    list: (next: WatchedPull[]) => {
      pulls = next
    },
    async look(next: PullOutcome | undefined, passed = 60_000) {
      stands = next
      clock += passed
      await watch.check()
    },
    said: () => outcomes.set.mock.calls.map(([body]) => [body.outcome, body.commit]),
  }
}

it('says nothing while checks run, then what came of them, once per commit', async () => {
  const h = harness()
  h.list([pull])
  await h.look(at('running'))
  await h.look(at('none'))
  await h.look(undefined)
  expect(h.said()).toEqual([])
  await h.look(at('failing'))
  await h.look(at('failing'))
  expect(h.said()).toEqual([['failing', 'c1']])
  expect(h.outcomes.set.mock.calls[0]?.[0]).toMatchObject({
    issueId: 'i1',
    since: 's1',
    checks: [{ name: 'test', log: 'Error' }],
  })
  // The logs of a commit are read once.
  expect(h.readFailed).toHaveBeenCalledTimes(1)
  await h.look(at('running', { commit: 'c2' }))
  await h.look(at('passing', { commit: 'c2' }))
  await h.look(at('ended', { commit: 'c2' }))
  expect(h.said().slice(1)).toEqual([
    ['passing', 'c2'],
    ['ended', 'c2'],
  ])
})

it('reports a failure beside a check that never ends', async () => {
  const h = harness()
  h.list([pull])
  await h.look(at('running', { failing }))
  await h.look(at('running', { failing }), PULL_REST_LIMIT_MS - 1)
  expect(h.said()).toEqual([])
  await h.look(at('running', { failing }), 1)
  expect(h.said()).toEqual([['failing', 'c1']])
  // A new commit waits again.
  await h.look(at('running', { failing, commit: 'c2' }))
  expect(h.said()).toHaveLength(1)
})

it('says how one ended, and does not ask for a merged one again', async () => {
  const h = harness()
  h.list([pull])
  const closed = (at: string) => ({ stands: { state: 'closed' as const, at } })
  await h.look(at('ended', closed('2026-12-29T12:00:00.000Z')))
  await h.look(at('ended', closed('2026-12-29T12:00:00.000Z')))
  // Opened and closed again between two looks.
  await h.look(at('ended', closed('2026-12-29T13:00:00.000Z')))
  await h.look(at('ended'))
  await h.look(at('ended'))
  expect(h.outcomes.set.mock.calls.map(([body]) => body.stands.state)).toEqual([
    'closed',
    'closed',
    'merged',
  ])
  expect(h.read).toHaveBeenCalledTimes(4)
})

it('gives no time for a failure beside a check that never ends', async () => {
  const h = harness()
  h.list([pull])
  await h.look(at('running', { failing }))
  await h.look(at('running', { failing }), PULL_REST_LIMIT_MS)
  expect(h.outcomes.set.mock.calls[0]?.[0].stands).toEqual({ state: 'open' })
})

it('keeps to its list: another pull request goes on when one cannot be read', async () => {
  const h = harness()
  h.list([pull, { ...pull, issueId: 'i2' }])
  h.read.mockRejectedValueOnce(new Error('no'))
  await h.look(at('failing'))
  expect(h.outcomes.set.mock.calls.map(([body]) => body.issueId)).toEqual(['i2'])
  h.list([])
  await h.look(at('failing'))
  expect(h.outcomes.retain).toHaveBeenLastCalledWith(new Set())
  // Switched on again it is looked at afresh.
  h.list([{ ...pull, issueId: 'i2' }])
  await h.look(at('failing'))
  expect(h.outcomes.set).toHaveBeenCalledTimes(2)
})

it('looks once a minute while it watches one, and not at all otherwise', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const h = harness()
  await h.watch.check()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(h.read).not.toHaveBeenCalled()
  h.list([pull])
  await h.watch.check()
  await vi.advanceTimersByTimeAsync(120_000)
  expect(h.read).toHaveBeenCalledTimes(3)
  h.watch.close()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(h.read).toHaveBeenCalledTimes(3)
})
